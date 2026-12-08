import { Key } from "selenium-webdriver"
import { EditorSession } from "./editor_session"
import { EditorPages } from "./editor_fixture"

jest.setTimeout(35000)

const pages = new EditorPages({
    "/": `<!doctype html>
        <div contenteditable="true" id="rich"><div><strong>alpha</strong> beta</div></div>
        <textarea id="plain"></textarea>`,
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

const fieldMode = () =>
    session.execute<string | null>(
        "return document.documentElement.dataset.vimceratopsFieldMode ?? null",
    )

async function openEditor(id: string): Promise<void> {
    await session.config({})
    await session.open(pages.url("/"), id)
}

/** Extend the native selection with Shift+Right, the way a user selects
 * text without the mouse. */
async function shiftRight(count = 1): Promise<void> {
    const actions = session.driver.actions().keyDown(Key.SHIFT)
    for (let index = 0; index < count; index++)
        actions.sendKeys(Key.ARROW_RIGHT)
    await actions.keyUp(Key.SHIFT).perform()
}

test("Shift+Arrow in a textarea enters visual and d deletes the range", async () => {
    await openEditor("plain")
    await session.execute(`
        const editor = document.getElementById("plain")
        editor.value = "hello world"
        editor.focus()
        editor.setSelectionRange(0, 0)
        return true
    `)

    await shiftRight(2)
    await session.waitForMode("visual")
    expect(await session.selection("plain")).toMatchObject({
        start: 0,
        end: 2,
    })

    await session.press("d")
    await session.waitForText("plain", "llo world")
})

test("Shift+Arrow in a rich editor enters visual and d deletes the range", async () => {
    await openEditor("rich")
    await session.execute(`
        const editor = document.getElementById("rich")
        const text = editor.querySelector("strong").firstChild
        editor.focus()
        document.getSelection().setBaseAndExtent(text, 0, text, 0)
        return true
    `)

    await shiftRight(2)
    await session.waitForMode("visual")
    expect(
        await session.execute<string>('return document.getSelection().toString()'),
    ).toBe("al")

    await session.press("d")
    await session.waitForText("rich", "pha beta")
})

test("Shift+Arrow in insert mode stays insert", async () => {
    await openEditor("plain")
    await session.press("i")
    await session.waitForMode("insert")
    await session.execute(`
        const editor = document.getElementById("plain")
        editor.value = "hello world"
        editor.focus()
        editor.setSelectionRange(0, 0)
        return true
    `)

    await shiftRight(2)
    expect(await fieldMode()).toBe("insert")
})
