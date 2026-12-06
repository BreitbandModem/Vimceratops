import { createServer } from "http"
import { AddressInfo } from "net"
import { Key } from "selenium-webdriver"
import { EditorSession } from "./editor_session"

jest.setTimeout(35000)

const server = createServer((_request, response) => {
    response.setHeader("Content-Type", "text/html")
    response.end('<!doctype html><div contenteditable="true" id="rich"><div><strong>alpha</strong></div><div><em>bravo</em></div></div><textarea id="plain"></textarea>')
})

let session: EditorSession
let url: string

beforeAll(async () => {
    await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve))
    url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`
    session = await EditorSession.start()
})
afterAll(async () => {
    await session.stop()
    await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()))
})
afterEach(() => session.reset())

async function openEditor(id: string) {
    await session.config({
        v: "mode editorvisual",
        "<Escape>": "composite unfocus | mode normal",
    })
    await session.open(url, id)
}

const selected = () => session.execute<string>(
    'return document.getSelection().toString()')

const waitForSelected = async (expected: string) => {
    await session.waitFor(`selection ${JSON.stringify(expected)}`, async () =>
        (await selected()) === expected)
    expect(await selected()).toBe(expected)
}

const textareaSelection = () => session.execute<[number, number, string]>(`
    const editor = document.getElementById("plain")
    return [editor.selectionStart, editor.selectionEnd, editor.selectionDirection]
`)

const waitForTextareaSelection = async (expected: [number, number, string]) => {
    await session.waitFor(`textarea selection ${JSON.stringify(expected)}`, async () =>
        JSON.stringify(await textareaSelection()) === JSON.stringify(expected))
    expect(await textareaSelection()).toEqual(expected)
}

test("v extends and reverses a rich-text selection; Esc keeps it selected", async () => {
    await openEditor("rich")
    const html = await session.execute<string>(`
        const editor = document.getElementById("rich")
        const text = editor.querySelector("strong").firstChild
        document.getSelection().setBaseAndExtent(text, 2, text, 2)
        return editor.innerHTML
    `)
    await session.press("v")
    await session.waitForMode("editorvisual")
    await session.press("l")
    await waitForSelected("p")
    await session.press("h", "h")
    await waitForSelected("l")
    // Leaving visual mode deselects: the caret lands on the selection's
    // own end.
    await session.press(Key.ESCAPE)
    await waitForSelected("")
    expect(await session.html("rich")).toBe(html)
})

test("v extends a textarea selection backward without losing its anchor", async () => {
    await openEditor("plain")
    await session.execute(`
        const editor = document.getElementById("plain")
        editor.value = "abc def"
        editor.setSelectionRange(3, 3)
    `)
    await session.press("v")
    await session.waitForMode("editorvisual")
    await session.press("l")
    await waitForTextareaSelection([3, 4, "forward"])
    await session.press("h", "h")
    await waitForTextareaSelection([2, 3, "backward"])
    // Leaving visual mode deselects to the selection's caret end.
    await session.press(Key.ESCAPE)
    await waitForTextareaSelection([2, 2, "forward"])
    expect(await session.text("plain")).toBe("abc def")
})

test("v extends from one styled line to the next without changing HTML", async () => {
    await openEditor("rich")
    const html = await session.execute<string>(`
        const editor = document.getElementById("rich")
        const text = editor.querySelector("strong").firstChild
        document.getSelection().setBaseAndExtent(text, 1, text, 1)
        return editor.innerHTML
    `)
    await session.press("v")
    await session.waitForMode("editorvisual")
    await session.press("j")
    await session.waitFor("a selection across both styled lines", async () => {
        const text = await selected()
        return text.includes("lpha") && text.includes("b")
    })
    await session.press("k")
    await waitForSelected("")
    expect(await session.html("rich")).toBe(html)
})
