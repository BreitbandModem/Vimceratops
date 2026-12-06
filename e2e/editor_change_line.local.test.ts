import { createServer } from "http"
import { AddressInfo } from "net"
import { EditorSession } from "./editor_session"

jest.setTimeout(35000)

// cc changes the caret's line: the line's content is emptied for
// replacement and insert mode takes over, without leaving the user stuck
// in the operator mode (the second c used to be unmapped and stranded
// every key press until Escape).

const server = createServer((_request, response) => {
    response.setHeader("Content-Type", "text/html")
    response.end('<!doctype html><div contenteditable="true" id="rich"><p>alpha</p><p><br></p><p>omega</p></div><textarea id="plain"></textarea>')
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
    await session.config({ c: "vim.operator_start c" })
    await session.open(url, id)
}

const paragraphs = () => session.texts("rich", "p")

const waitForParagraphs = async (expected: string[]) => {
    await session.waitFor(`paragraphs ${JSON.stringify(expected)}`, async () =>
        JSON.stringify(await paragraphs()) === JSON.stringify(expected))
    expect(await paragraphs()).toEqual(expected)
}

const startChange = async () => {
    await session.press("c")
    await session.waitForMode("editoroperator")
    await session.press("c")
    await session.waitForMode("insert")
}

test("cc empties the line and enters insert mode for its replacement", async () => {
    await openEditor("rich")
    await session.execute(`
        const text = document.querySelector("#rich p").firstChild
        document.getSelection().setBaseAndExtent(text, 2, text, 2)
        return true
    `)
    await startChange()
    await waitForParagraphs(["", "", "omega"])
    await session.press("N", "E", "W")
    await waitForParagraphs(["NEW", "", "omega"])
})

test("cc on an empty line enters insert mode and keeps the line's break", async () => {
    await openEditor("rich")
    await session.execute(`
        const empty = document.querySelectorAll("#rich p")[1]
        document.getSelection().setBaseAndExtent(empty, 0, empty, 0)
        return true
    `)
    await startChange()
    await session.press("X")
    await waitForParagraphs(["alpha", "X", "omega"])
})

test("cc empties a textarea line and enters insert mode", async () => {
    await openEditor("plain")
    await session.execute(`
        const plain = document.getElementById("plain")
        plain.value = "alpha\\nbeta\\ngamma"
        plain.setSelectionRange(7, 7)
        return true
    `)
    await startChange()
    await session.waitFor("the textarea line to empty", async () =>
        (await session.text("plain")) === "alpha\n\ngamma")
    expect(await session.text("plain")).toBe("alpha\n\ngamma")
    await session.press("N", "E", "W")
    await session.waitFor("the replacement text", async () =>
        (await session.text("plain")) === "alpha\nNEW\ngamma")
    expect(await session.text("plain")).toBe("alpha\nNEW\ngamma")
})
