import { createServer } from "http"
import { AddressInfo } from "net"
import { EditorSession } from "./editor_session"

jest.setTimeout(35000)

// A 200-word line: h/l must not rescan the editor on every key.
const markup = Array.from({ length: 200 }, (_, i) => `<span>word${i} </span>`).join("")
const server = createServer((_request, response) => {
    response.setHeader("Content-Type", "text/html")
    response.end(`<div id="editor" contenteditable="true">${markup}</div>`)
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

test("h/l keep rich text intact without rescanning the editor on each key", async () => {
    await session.config({
        h: "vim.backward_char",
        l: "vim.forward_char",
    })
    await session.open(url, "editor")
    await session.execute(`
        const editor = document.getElementById("editor")
        const text = editor.lastElementChild.firstChild
        document.getSelection().setBaseAndExtent(text, 3, text, 3)
    `)
    const start = Date.now()
    await session.press("hhhhhhllllll")
    expect(Date.now() - start).toBeLessThan(3000)
    const caret = () => session.execute<[string, number]>(`
        const selection = document.getSelection()
        return [selection.anchorNode.textContent, selection.anchorOffset]
    `)
    await session.waitFor("caret to return to word199", async () =>
        JSON.stringify(await caret()) === JSON.stringify(["word199 ", 3]))
    expect(await caret()).toEqual(["word199 ", 3])
    expect(await session.html("editor")).toBe(markup)
})
