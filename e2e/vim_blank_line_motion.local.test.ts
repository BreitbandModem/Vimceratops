import { createServer } from "http"
import { AddressInfo } from "net"
import { EditorSession } from "./editor_session"

jest.setTimeout(35000)

// j crosses an empty rich-text line and k returns to it. The page mimics a
// ProseMirror document with an empty paragraph (<div><br></div>).
const server = createServer((_request, response) => {
    response.setHeader("Content-Type", "text/html")
    response.end('<!doctype html><div contenteditable="true" id="editor"><div>alpha</div><div><br></div><div>charlie</div></div>')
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

test("j crosses an empty rich-text line and k returns to it", async () => {
    await session.config({
        j: "vim.next_line",
        k: "vim.previous_line",
    })
    await session.open(url, "editor")
    const html = await session.execute<string>(`
        const editor = document.getElementById("editor")
        const first = editor.firstElementChild.firstChild
        document.getSelection().setBaseAndExtent(first, 0, first, 0)
        return editor.innerHTML
    `)
    const caret = () => session.execute<[string, number]>(`
        const selection = document.getSelection()
        const node = selection.anchorNode
        return [node.textContent, selection.anchorOffset]
    `)
    await session.press("j")
    await session.waitFor("caret on the blank line", async () =>
        JSON.stringify(await caret()) === JSON.stringify(["", 0]))
    expect(await caret()).toEqual(["", 0])
    await session.press("j")
    await session.waitFor("caret on charlie", async () =>
        JSON.stringify(await caret()) === JSON.stringify(["charlie", 0]))
    expect(await caret()).toEqual(["charlie", 0])
    await session.press("k")
    await session.waitFor("caret back on the blank line", async () =>
        JSON.stringify(await caret()) === JSON.stringify(["", 0]))
    expect(await caret()).toEqual(["", 0])
    expect(await session.html("editor")).toBe(html)
})
