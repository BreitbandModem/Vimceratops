import { createServer } from "http"
import { AddressInfo } from "net"
import { Key } from "selenium-webdriver"
import { EditorSession } from "./editor_session"

jest.setTimeout(35000)

// Regression tests for mode stranding: a mode that blocks unmapped keys
// must not outlive the key that was supposed to finish it. The detector is
// h, which moves the caret in input mode but is unmapped (and therefore
// blocked) in the editoroperator and editorvisualline capture modes.

const server = createServer((_request, response) => {
    response.setHeader("Content-Type", "text/html")
    response.end('<!doctype html><div contenteditable="true" id="rich"><p>alpha</p><p>two words</p></div>')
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

async function openEditor() {
    await session.config(
        {
            y: "vim.operator_start y",
            c: "vim.operator_start c",
            h: "vim.backward_char",
            V: "vim.visual_line_start",
            d: "vim.operator_start d",
        },
        { inputmodeblockunmapped: "true" },
    )
    await session.open(url, "rich")
}

const caret = () => session.execute<[string, number]>(`
    const selection = document.getSelection()
    return [selection.focusNode.textContent, selection.focusOffset]
`)

const waitForCaret = async (expected: [string, number]) => {
    await session.waitFor(`caret ${JSON.stringify(expected)}`, async () =>
        JSON.stringify(await caret()) === JSON.stringify(expected))
    expect(await caret()).toEqual(expected)
}

const paragraphs = () => session.texts("rich", "p")

const place = (offset: number) => session.execute(`
    const text = document.querySelector("#rich p").firstChild
    document.getSelection().setBaseAndExtent(text, ${offset}, text, ${offset})
    return true
`)

test("a failed yy returns to input mode instead of stranding in operator mode", async () => {
    await openEditor()
    await place(2)
    await session.press("y")
    await session.waitForMode("editoroperator")
    // The transient failure: the DOM selection is outside the editor when
    // the second y completes the yank.
    await session.execute(`
        document.getSelection().setBaseAndExtent(document.body, 0, document.body, 0)
        return true
    `)
    await session.press("y")
    await session.waitForMode("input")
    await place(2)
    await session.press("h")
    await waitForCaret(["alpha", 1])
})

test("c followed by an unsupported key aborts back to input mode", async () => {
    await openEditor()
    await place(2)
    await session.press("c")
    await session.waitForMode("editoroperator")
    // j is no operator motion: Vim cancels the pending operator on it.
    await session.press("j")
    await session.waitForMode("input")
    await place(2)
    await session.press("h")
    await waitForCaret(["alpha", 1])
    expect(await paragraphs()).toEqual(["alpha", "two words"])
})

test("a navigation key cancels the pending operator without editing", async () => {
    await openEditor()
    await place(2)
    await session.press("d")
    await session.waitForMode("editoroperator")
    // ArrowDown is not an operator motion and must not type either; it
    // cancels the operator and then reaches the page normally.
    await session.press(Key.ARROW_DOWN)
    await session.waitForMode("input")
    await place(2)
    await session.press("h")
    await waitForCaret(["alpha", 1])
    expect(await paragraphs()).toEqual(["alpha", "two words"])
})

test("a multi-key operator prefix still completes its motion", async () => {
    await openEditor()
    await session.execute(`
        const text = document.querySelectorAll("#rich p")[1].firstChild
        document.getSelection().setBaseAndExtent(text, 4, text, 4)
        return true
    `)
    await session.press("c")
    await session.waitForMode("editoroperator")
    // g alone is a prefix (ge, gE, gg): it must not trigger the abort.
    await session.press("g")
    await session.press("e")
    await session.waitForMode("insert")
    await session.waitFor("the word to be changed", async () =>
        JSON.stringify(await paragraphs()) === JSON.stringify(["alpha", "twowords"]))
    expect(await paragraphs()).toEqual(["alpha", "twowords"])
})

test("V d returns to input mode after deleting the line", async () => {
    await openEditor()
    await session.execute(`
        const text = document.querySelectorAll("#rich p")[1].firstChild
        document.getSelection().setBaseAndExtent(text, 2, text, 2)
        return true
    `)
    await session.press("V")
    await session.waitForMode("editorvisualline")
    await session.press("d")
    await session.waitForMode("input")
    await place(2)
    await session.press("h")
    await waitForCaret(["alpha", 1])
    expect(await paragraphs()).toEqual(["alpha"])
})
