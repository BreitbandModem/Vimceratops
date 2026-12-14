import { existsSync, readFileSync } from "fs"
import { join } from "path"
import { Key } from "selenium-webdriver"
import { EditorSession } from "./editor_session"
import { EditorPages } from "./editor_fixture"

jest.setTimeout(45000)

// The CM5 model adapter reads and writes the page's `CodeMirror` instance
// instead of treating its hidden textarea as a flat field. These cases
// exercise the production probe and adapter against the real CodeMirror 5
// sandbox: motions, line operations, search and history must land in CM5's
// document and its visible cursor, not in the hidden input mirror.
const bundlePath = join(__dirname, "sandboxes", "dist", "codemirror5.js")
const ready = existsSync(bundlePath)
const cm5Test = ready ? test : test.skip
const bundle = ready
    ? readFileSync(bundlePath, "utf8").replace(/<\/script/gi, "<\\/script")
    : ""

const initial = "alpha beta gamma\nsecond line\nthird line"

const page = (script = "") => `<!doctype html>
    <div id="editor"></div>
    <script>${bundle}</script>
    <script>${script}</script>`

const pages = new EditorPages({
    "/": page(),
    // The same editor with the wrapper expando removed: the resolver must
    // decline instead of flat-editing the hidden textarea.
    "/no-instance": page(`
        delete document.querySelector(".CodeMirror").CodeMirror
    `),
})

let session: EditorSession

beforeAll(async () => {
    if (!ready) return
    await pages.listen()
    session = await EditorSession.start()
})
beforeEach(async () => {
    if (!ready) return
    await session.config({ "/": "vim.search beta" }, {
        inputmodeblockunmapped: "true",
    })
})
afterAll(async () => {
    if (!ready) return
    await session.stop()
    await pages.close()
})
afterEach(() => session.reset())

async function open(path = "/"): Promise<void> {
    await session.open(pages.url(path), "cm5-editor")
    await session.execute<boolean>(
        `return window.reset(${JSON.stringify(initial)})`)
}

const docText = (): Promise<string> =>
    session.execute<string>("return window.docText()")
const caret = (): Promise<number> =>
    session.execute<number>("return window.caret()")
const range = (): Promise<{ anchor: number; focus: number; text: string }> =>
    session.execute("return window.range()")

async function place(needle: string, offset = 0): Promise<void> {
    const placed = await session.execute<boolean>(
        `return window.placeAt(${JSON.stringify(needle)}, ${offset})`)
    expect(placed).toBe(true)
    await session.execute(`
        return new Promise(resolve =>
            requestAnimationFrame(() =>
                requestAnimationFrame(() => setTimeout(resolve, 0))))`)
}

const expectText = async (text: string): Promise<void> => {
    await session.waitFor(
        `CM5 document ${JSON.stringify(text)}`,
        async () => (await docText()) === text,
    )
    expect(await docText()).toBe(text)
}

const expectCaret = async (offset: number): Promise<void> => {
    await session.waitFor(
        `CM5 caret ${offset}`,
        async () => (await caret()) === offset,
    )
    expect(await caret()).toBe(offset)
}

async function pressControl(key: string): Promise<void> {
    await session.driver.actions()
        .keyDown(Key.CONTROL)
        .sendKeys(key)
        .keyUp(Key.CONTROL)
        .perform()
}

const promptDisplay = () =>
    session.execute<string>(
        'return document.getElementById("vimceratops-commandline")?.style.display ?? "missing"',
    )

/** Drive the real / prompt through the guest commandline. */
async function promptSearch(query: string): Promise<void> {
    await session.press("/")
    await session.waitFor("the commandline to own focus", async () =>
        await session.execute<boolean>(
            'return document.activeElement === document.querySelector("#vimceratops-commandline input")',
        ))
    await session.press(query)
    await session.press(Key.ENTER)
    await session.waitFor("the commandline to close", async () =>
        (await promptDisplay()) === "none")
}

cm5Test("motions move the CM5 model caret and visible cursor", async () => {
    await open()
    await place("alpha")
    await session.press("w")
    await session.waitForMode("input")
    await expectCaret(initial.indexOf("beta"))
    await session.press("$")
    await session.waitForMode("input")
    await expectCaret(initial.indexOf("\n"))

    // The editor owns the visible cursor: focus class and cursor visibility
    // follow CM5's own state, not the hidden textarea.
    expect(await session.execute<boolean>(
        'return document.querySelector(".CodeMirror").classList.contains("CodeMirror-focused")',
    )).toBe(true)
    expect(await session.execute<string>(
        'return getComputedStyle(document.querySelector(".CodeMirror-cursors")).visibility',
    )).toBe("visible")
})

cm5Test("dd, cc and p/P edit the CM5 document", async () => {
    await open()
    await place("beta")
    await session.press("d")
    await session.waitForMode("editoroperator")
    await session.press("d")
    await session.waitForMode("input")
    await expectText("second line\nthird line")

    await session.execute<boolean>(
        `return window.reset(${JSON.stringify(initial)})`)
    await place("beta")
    await session.press("c")
    await session.waitForMode("editoroperator")
    await session.press("c")
    await session.waitForMode("insert")
    await session.press(Key.ESCAPE)
    await session.waitForMode("input")
    await expectText("\nsecond line\nthird line")

    await session.execute<boolean>(
        `return window.reset(${JSON.stringify(initial)})`)
    await place("beta")
    await session.press("y")
    await session.waitForMode("editoroperator")
    await session.press("y")
    await session.waitForMode("input")
    await session.press("p")
    await session.waitForMode("input")
    await expectText(
        "alpha beta gamma\nalpha beta gamma\nsecond line\nthird line")

    await place("second")
    await session.press("P")
    await session.waitForMode("input")
    await expectText(
        "alpha beta gamma\nalpha beta gamma\nalpha beta gamma\nsecond line\nthird line")
})

cm5Test("visual-line delete edits whole CM5 lines", async () => {
    await open()
    await place("second")
    await session.press("V")
    await session.waitForMode("editorvisualline")
    await session.press("d")
    await session.waitForMode("input")
    await expectText("alpha beta gamma\nthird line")
})

cm5Test("search selects the model range", async () => {
    await open()
    await place("alpha")
    await session.press("/")
    await session.waitForMode("input")
    await session.waitFor("the CM5 range to select beta", async () =>
        JSON.stringify(await range()) === JSON.stringify({
            anchor: initial.indexOf("beta"),
            focus: initial.indexOf("beta") + "beta".length,
            text: "beta",
        }))
    expect(await range()).toEqual({
        anchor: initial.indexOf("beta"),
        focus: initial.indexOf("beta") + "beta".length,
        text: "beta",
    })
})

cm5Test("undo and redo restore the CM5 document and caret", async () => {
    await open()
    await place("beta")
    await session.press("x")
    await session.waitForMode("input")
    await expectText("alpha eta gamma\nsecond line\nthird line")
    await session.press("u")
    await session.waitForMode("input")
    await expectText(initial)
    await expectCaret(initial.indexOf("beta"))
    await pressControl("r")
    await session.waitForMode("input")
    await expectText("alpha eta gamma\nsecond line\nthird line")
})

cm5Test("the / prompt searches the CM5 model", async () => {
    await session.config({ "/": "prompt_search forward" })
    await open()
    await place("alpha")
    await promptSearch("beta")
    await session.waitFor("the CM5 range to select beta", async () =>
        JSON.stringify(await range()) === JSON.stringify({
            anchor: initial.indexOf("beta"),
            focus: initial.indexOf("beta") + "beta".length,
            text: "beta",
        }))
    expect(await range()).toEqual({
        anchor: initial.indexOf("beta"),
        focus: initial.indexOf("beta") + "beta".length,
        text: "beta",
    })
})

cm5Test("linewise o reverses direction and k extends backwards", async () => {
    await open()
    await place("second")
    await session.press("V")
    await session.waitForMode("editorvisualline")
    await session.press("o")
    const reversed = await range()
    expect(reversed.anchor).toBeGreaterThan(reversed.focus)
    await session.press("k")
    const extended = await range()
    expect(extended.anchor).toBeGreaterThan(extended.focus)
    expect(extended.text).toContain("alpha beta gamma")
    expect(extended.text).toContain("second line")
})

cm5Test("y restores the CM5 caret after a word yank", async () => {
    await open()
    await place("beta")
    await session.press("y")
    await session.waitForMode("editoroperator")
    await session.press("i")
    await session.press("w")
    await session.waitForMode("input")
    await expectCaret(initial.indexOf("beta"))
})

cm5Test("a CM5 page without a reachable instance declines safely", async () => {
    await open("/no-instance")
    await place("beta")
    await session.press("x")
    await session.waitForMode("input")
    // No flat fallback: the hidden textarea must never be edited as if it
    // were the document, so the CM5 document stays unchanged.
    expect(await docText()).toBe(initial)
})
