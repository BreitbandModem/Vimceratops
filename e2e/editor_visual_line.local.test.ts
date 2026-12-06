import { createServer } from "http"
import { AddressInfo } from "net"
import { Key } from "selenium-webdriver"
import { EditorSession } from "./editor_session"

jest.setTimeout(35000)

const server = createServer((_request, response) => {
    response.setHeader("Content-Type", "text/html")
    response.end('<!doctype html><div contenteditable="true" id="rich"><h2>Title</h2><p><strong>alpha</strong></p><p><br></p><p>omega</p></div><textarea id="plain"></textarea>')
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
        V: "composite vim.visual_line_start ; mode editorvisualline",
        "<Escape>": "composite unfocus | mode normal",
    })
    await session.open(url, id)
}

const startVisualLine = async () => {
    await session.press("V")
    await session.waitForMode("editorvisualline")
}

const bounds = () => session.execute<[number, number, number, number]>(`
    const editor = document.getElementById("rich")
    const selection = document.getSelection(), range = selection.getRangeAt(0)
    if (range.startContainer !== editor || range.endContainer !== editor) return [-1, -1, -1, -1]
    return [range.startOffset, range.endOffset, selection.anchorOffset, selection.focusOffset]
`)

const waitForBounds = async (expected: [number, number, number, number]) => {
    await session.waitFor(`rich bounds ${JSON.stringify(expected)}`, async () =>
        JSON.stringify(await bounds()) === JSON.stringify(expected))
    expect(await bounds()).toEqual(expected)
}

const textareaSelection = () => session.execute<[number, number, string]>(`
    const editor = document.getElementById("plain")
    return [editor.selectionStart, editor.selectionEnd, editor.selectionDirection]
`)

const waitForSelection = async (expected: [number, number, string]) => {
    await session.waitFor(`textarea selection ${JSON.stringify(expected)}`, async () =>
        JSON.stringify(await textareaSelection()) === JSON.stringify(expected))
    expect(await textareaSelection()).toEqual(expected)
}

test("V selects whole rich-text blocks across a heading and empty paragraph", async () => {
    await openEditor("rich")
    const html = await session.execute<string>(`
        const editor = document.getElementById("rich")
        const text = editor.querySelector("strong").firstChild
        document.getSelection().setBaseAndExtent(text, 2, text, 2)
        return editor.innerHTML
    `)
    await startVisualLine()
    await waitForBounds([1, 2, 1, 2])
    await session.press("j", "j")
    await waitForBounds([1, 4, 1, 4])
    await session.press("k", "k", "k")
    await waitForBounds([0, 2, 2, 0])
    // Leaving visual line mode deselects into the focus line's start.
    await session.press(Key.ESCAPE)
    await session.waitFor("the caret in the heading", async () => {
        const [collapsed, text, offset] = await session.execute<[boolean, string | null, number]>(`
            const selection = document.getSelection()
            return [
                selection.isCollapsed,
                selection.focusNode ? selection.focusNode.textContent : null,
                selection.focusOffset,
            ]
        `)
        return collapsed && text === "Title" && offset === 0
    })
    expect(await session.html("rich")).toBe(html)
})

test("V selects complete textarea lines, including their newline", async () => {
    await openEditor("plain")
    await session.execute(`
        const editor = document.getElementById("plain")
        editor.value = "alpha\\nbeta\\ngamma"
        editor.setSelectionRange(8, 8)
    `)
    await startVisualLine()
    await waitForSelection([6, 11, "forward"])
    await session.press("j")
    await waitForSelection([6, 16, "forward"])
    await session.press("k", "k")
    await waitForSelection([0, 11, "backward"])
    // Leaving visual line mode deselects into the focus line's start.
    await session.press(Key.ESCAPE)
    await waitForSelection([0, 0, "forward"])
    expect(await session.text("plain")).toBe("alpha\nbeta\ngamma")
})
