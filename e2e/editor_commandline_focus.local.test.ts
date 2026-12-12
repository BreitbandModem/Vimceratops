import { existsSync, readFileSync } from "fs"
import { join } from "path"
import { By, Key } from "selenium-webdriver"
import { EditorSession } from "./editor_session"
import { EditorPages } from "./editor_fixture"
import { bundleFile, SANDBOXES } from "./sandboxes/registry"
import { waitForFrameGuest } from "./utils"

jest.setTimeout(35000)

// Rich editors call element.focus() from their own transaction handlers. Jira
// is the reported case, but any ProseMirror-like editor can do the same. The
// commandline must keep the keyboard even while the page tries to pull focus
// back; a real click is a deliberate focus move and cancels the prompt instead.

/** ProseMirror's focus() also writes its own state selection back to the DOM.
 * Jira retries it after the prompt steals focus, so a prompted search must
 * survive that late write. */
const prosemirror = SANDBOXES.find(sandbox => sandbox.id === "prosemirror")
const prosemirrorFile = prosemirror
    ? join(__dirname, "sandboxes", "dist", bundleFile(prosemirror))
    : ""
const prosemirrorReady = !!prosemirrorFile && existsSync(prosemirrorFile)
const prosemirrorBundle = prosemirrorReady
    ? readFileSync(prosemirrorFile, "utf8").replace(/<\/script/gi, "<\\/script")
    : ""
const prosemirrorTest = prosemirrorReady ? test : test.skip

const pages = new EditorPages({
    "/": `<!doctype html>
        <body>
        <textarea id="editor">one beta two beta three</textarea>
        <script>
            const editor = document.getElementById("editor")
            window.steals = 0
            window.stealOnBlur = false
            editor.addEventListener("blur", () => {
                if (!window.stealOnBlur) return
                setTimeout(() => {
                    window.steals += 1
                    editor.focus()
                }, 0)
            })
        </script>
        </body>`,
    "/frame": `<!doctype html>
        <body>
        <textarea id="top-editor"></textarea>
        <iframe id="hidden" src="/plain"
            style="width:1px;height:1px;border:0;position:fixed;left:-100px;top:-100px"></iframe>
        </body>`,
    "/plain": `<!doctype html>
        <body>
        <textarea id="frame-editor">one beta two beta three</textarea>
        <script>
            const editor = document.getElementById("frame-editor")
            window.steals = 0
            window.stealOnBlur = false
            editor.addEventListener("blur", () => {
                if (!window.stealOnBlur) return
                setTimeout(() => {
                    window.steals += 1
                    editor.focus()
                }, 0)
            })
        </script>
        </body>`,
    ...(prosemirrorReady ? {
        "/jira": `<!doctype html>
            <style>[contenteditable]{white-space:pre-wrap}</style>
            <div id="editor"></div>
            <script>${prosemirrorBundle}</script>
            <script>
                // Jira's view retries focus() after the prompt takes it. The
                // retry's focus() re-applies ProseMirror's state selection.
                const editor = document.querySelector("#pm-editor")
                window.retryFocus = false
                editor.addEventListener("focus", () => {
                    setTimeout(() => {
                        if (window.retryFocus &&
                            document.activeElement === editor)
                            window.view.focus()
                    }, 0)
                })
            </script>`,
    } : {}),
})

let session: EditorSession

beforeAll(async () => {
    await pages.listen()
    session = await EditorSession.start()
})
afterAll(async () => {
    await session.stop()
    await pages.close()
})
afterEach(() => session.reset())

const promptDisplay = () =>
    session.execute<string>(
        'return document.getElementById("vimceratops-commandline")?.style.display ?? "missing"',
    )

const promptHasFocus = () =>
    session.execute<boolean>(
        'return document.activeElement === document.querySelector("#vimceratops-commandline input")',
    )

const promptValue = () =>
    session.execute<string>(
        'return document.querySelector("#vimceratops-commandline input")?.value ?? ""',
    )

/** Drive the real prompt with real key events, so a page stealing focus from
 * the prompt cannot pass unnoticed. */
async function typePrompt(query: string): Promise<void> {
    await session.press("/")
    await session.waitFor("the prompt", async () =>
        (await promptDisplay()) === "flex")
    await session.waitFor("the prompt to own focus", async () =>
        await promptHasFocus())
    await session.press(query)
    await session.press(Key.ENTER)
    await session.waitFor("the prompt to close", async () =>
        (await promptDisplay()) === "none")
}

async function openTopEditor(): Promise<void> {
    await session.config({ "/": "prompt_search forward" })
    // session.open leaves the test build in the guest's normal mode via F8.
    await session.open(pages.url("/"), "editor")
    await session.execute(`
        const editor = document.getElementById("editor")
        editor.setSelectionRange(0, 0)
        return true
    `)
}

test("a page focus() cannot steal from the open prompt", async () => {
    await openTopEditor()
    await session.execute("window.stealOnBlur = true; return true")

    await session.press("/")
    await session.waitFor(
        "the page to try stealing focus",
        async () => (await session.execute<number>("return window.steals")) >= 1,
    )
    expect(await promptHasFocus()).toBe(true)

    // Real key events, not input.sendKeys: those would focus the input for us.
    await session.press("beta")
    expect(await promptValue()).toBe("beta")

    await session.press(Key.ENTER)
    await session.waitFor("the prompt to close", async () =>
        (await promptDisplay()) === "none")
    const selection = await session.selection("editor")
    expect([selection.start, selection.end]).toEqual([4, 8])
})

test("a child-frame editor cannot steal from the top-frame prompt", async () => {
    const frameDocument = 'document.getElementById("hidden").contentDocument'
    await session.config({ "/": "prompt_search forward" })
    await session.driver.get(pages.url("/frame"))
    await session.waitFor("the hidden editor", async () =>
        await session.execute<boolean>(
            `return Boolean(${frameDocument}?.getElementById("frame-editor"))`,
        ))
    await waitForFrameGuest(session.driver, "hidden")
    await session.execute(`
        const doc = ${frameDocument}
        const editor = doc.getElementById("frame-editor")
        editor.setSelectionRange(0, 0)
        editor.focus()
        doc.defaultView.stealOnBlur = true
        return true
    `)
    // F8 enters the guest's normal mode in the test build.
    await session.press(Key.F8)
    await session.waitForMode("input")

    await session.press("/")
    await session.waitFor("the top-frame prompt", async () =>
        (await promptDisplay()) === "flex")
    await session.waitFor(
        "the child page to try stealing focus",
        async () =>
            (await session.execute<number>(
                `return ${frameDocument}.defaultView.steals`,
            )) >= 1,
    )
    expect(await promptHasFocus()).toBe(true)

    await session.press("beta")
    expect(await promptValue()).toBe("beta")
    await session.press(Key.ENTER)
    await session.waitFor("the hidden editor selection", async () => {
        const selection = await session.execute<[number, number]>(`
            const editor = ${frameDocument}.getElementById("frame-editor")
            return [editor.selectionStart, editor.selectionEnd]
        `)
        return JSON.stringify(selection) === "[4,8]"
    })
})

test("a real click outside the prompt cancels it", async () => {
    await openTopEditor()
    await session.execute("window.stealOnBlur = true; return true")
    await session.press("/")
    await session.waitFor("the prompt", async () =>
        (await promptDisplay()) === "flex")

    await session.driver.findElement(By.id("editor")).click()
    await session.waitFor("the prompt to cancel", async () =>
        (await promptDisplay()) === "none")
    expect(await session.execute<string>("return document.activeElement.id"))
        .toBe("editor")
})

test("the focus guard is inert once the prompt closes", async () => {
    await openTopEditor()
    await session.press("/")
    await session.waitFor("the prompt", async () =>
        (await promptDisplay()) === "flex")
    await session.press(Key.ESCAPE)
    await session.waitFor("the prompt to close", async () =>
        (await promptDisplay()) === "none")

    // The page's own focus call works normally again.
    expect(
        await session.execute<string>(`
            document.getElementById("editor").focus()
            return document.activeElement.id
        `),
    ).toBe("editor")
})

prosemirrorTest("a ProseMirror focus retry cannot undo a prompted search", async () => {
    await session.config({ "/": "prompt_search forward", n: "vim.search_next" })
    await session.driver.get(pages.url("/jira"))
    await session.waitFor("the ProseMirror sandbox", async () =>
        await session.execute<boolean>("return Boolean(window.ready)"), 15000)
    await session.waitFor("the test config", async () =>
        await session.execute<boolean>(
            'return document.documentElement.dataset.vimceratopsTestReady === "1"',
        ), 10000)
    await session.driver.findElement(By.css("#pm-editor")).click()
    await session.press(Key.F8)
    await session.waitForMode("input")
    await session.execute(`
        window.reset("alpha beta gamma\\nsecond delta line\\nthird delta line")
        window.placeAt("alpha", 0)
        window.retryFocus = true
        return true
    `)

    // Both the DOM selection and ProseMirror's own state must land on the new
    // query and stay there after the page's delayed view.focus().
    const waitForMatch = async (text: string, line: string) => {
        await session.waitFor(`the ${text} match on ${line}`, async () => {
            const model = await session.execute<{ text: string }>(
                "return window.range()")
            const dom = await session.selection("pm-editor")
            return model.text === text && dom.text === text &&
                dom.focusText === line
        })
        expect((await session.execute<{ text: string }>("return window.range()")).text)
            .toBe(text)
    }

    await typePrompt("beta")
    await waitForMatch("beta", "alpha beta gamma")
    await typePrompt("delta")
    await waitForMatch("delta", "second delta line")
    await session.press("n")
    await waitForMatch("delta", "third delta line")
})
