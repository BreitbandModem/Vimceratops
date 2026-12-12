import { By, Key } from "selenium-webdriver"
import { EditorSession } from "./editor_session"
import { EditorPages } from "./editor_fixture"
import { waitForFrameGuest } from "./utils"

jest.setTimeout(35000)

// The commandline is rendered in the top frame. An editor inside an iframe
// (Google Docs' hidden accessibility frame is the motivating case) must open
// the prompt in the top document and still run the search in its own frame.

const pages = new EditorPages({
    "/": `<!doctype html>
        <body>
        <textarea id="top-editor"></textarea>
        <iframe id="hidden" src="/plain"
            style="width:1px;height:1px;border:0;position:fixed;left:-100px;top:-100px"></iframe>
        </body>`,
    "/plain": `<!doctype html><body>
        <textarea id="frame-editor">alpha beta gamma</textarea>
        </body>`,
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

const frameDocument = `document.getElementById("hidden").contentDocument`

async function focusHiddenEditor(offset = 0): Promise<void> {
    await session.waitFor("the hidden editor", async () =>
        session.execute<boolean>(
            `return Boolean(${frameDocument}?.getElementById("frame-editor"))`,
        ),
    )
    await waitForFrameGuest(session.driver, "hidden")
    await session.execute(`
        const doc = ${frameDocument}
        const editor = doc.getElementById("frame-editor")
        editor.value = "alpha beta gamma"
        editor.setSelectionRange(${offset}, ${offset})
        editor.focus()
        return true
    `)
    await session.press(Key.F8)
    await session.waitForMode("input")
}

const frameSelection = () =>
    session.execute<[number, number]>(`
        const editor = ${frameDocument}.getElementById("frame-editor")
        return [editor.selectionStart, editor.selectionEnd]
    `)

const promptDisplay = () =>
    session.execute<string>(
        'return document.getElementById("vimceratops-commandline")?.style.display ?? "missing"',
    )

test("/ opens the prompt in the top frame and searches the hidden editor", async () => {
    await session.config({ "/": "prompt_search forward" })
    await session.driver.get(pages.url("/"))
    await focusHiddenEditor(0)

    await session.press("/")
    await session.waitFor(
        "the top-frame commandline",
        async () => (await promptDisplay()) === "flex",
    )
    // The child frame must not render a prompt of its own.
    expect(
        await session.execute<boolean>(`
            return Boolean(${frameDocument}.getElementById("vimceratops-commandline"))
        `),
    ).toBe(false)

    const input = await session.driver.findElement(
        By.css("#vimceratops-commandline input"),
    )
    await input.sendKeys("beta", Key.ENTER)

    await session.waitFor(
        "the hidden editor selection",
        async () => JSON.stringify(await frameSelection()) === "[6,10]",
    )
    expect(await frameSelection()).toEqual([6, 10])
    await session.waitFor(
        "the commandline to close",
        async () => (await promptDisplay()) === "none",
    )
})

test("Escape cancels the top-frame prompt and leaves the caret alone", async () => {
    await session.config({ "/": "prompt_search forward" })
    await session.driver.get(pages.url("/"))
    await focusHiddenEditor(3)

    await session.press("/")
    await session.waitFor(
        "the top-frame commandline",
        async () => (await promptDisplay()) === "flex",
    )
    const input = await session.driver.findElement(
        By.css("#vimceratops-commandline input"),
    )
    await input.sendKeys(Key.ESCAPE)
    await session.waitFor(
        "the commandline to close",
        async () => (await promptDisplay()) === "none",
    )
    expect(await frameSelection()).toEqual([3, 3])
    // The top-frame editor never received the keys.
    expect(await session.text("top-editor")).toBe("")
})
