import { createServer } from "http"
import { AddressInfo } from "net"
import { EditorSession } from "./editor_session"

jest.setTimeout(35000)

// An editor whose Backspace handler behaves like Slack's: it deletes
// through its own model, then drops the emptied code span, merges the
// neighbors and lands the caret at the END of that merged run - the
// end of the line for a single span, just before the next span for
// two. Vim's c instead leaves the caret where the changed text began.
// The input handler models a page that re-renders a programmatic
// deletion (x, D and C delete without a keydown) and resets the caret
// to the block start; keepChangeCaret must restore it.

const server = createServer((_request, response) => {
    response.setHeader("Content-Type", "text/html; charset=utf-8")
    response.end(`<!doctype html>
        <div contenteditable="true" id="editor">
            <p>ab<code>one</code>cd<code>two</code>ef</p>
            <p>solo<code>mid</code>tail</p>
        </div>
        <div contenteditable="true" id="sections"><p>first</p><p>second</p><p>third</p></div>
        <textarea id="plain"></textarea>
        <script>
        const editor = document.getElementById("editor")
        function caretBlock() {
            const selection = document.getSelection()
            const focus = selection.focusNode
            return focus &&
                (focus.nodeType === 3 ? focus.parentElement : focus).closest("p")
        }
        function dropEmptyCodes() {
            for (const code of [...editor.querySelectorAll("code")])
                if (!code.textContent.length) code.remove()
        }
        function blockStart() {
            const block = caretBlock()
            if (!block) return
            const selection = document.getSelection()
            const text = [...block.childNodes].find(node => node.nodeType === 3)
            if (text) selection.setBaseAndExtent(text, 0, text, 0)
            else {
                const range = document.createRange()
                range.setStart(block, 0)
                selection.removeAllRanges()
                selection.addRange(range)
            }
        }
        editor.addEventListener("keydown", event => {
            if (event.key !== "Backspace") return
            const selection = document.getSelection()
            if (selection.isCollapsed || !selection.rangeCount) return
            const block = caretBlock()
            if (!block) return
            event.preventDefault()
            selection.getRangeAt(0).deleteContents()
            dropEmptyCodes()
            block.normalize()
            const text = [...block.childNodes].find(node => node.nodeType === 3)
            if (text) selection.setBaseAndExtent(text, text.length, text, text.length)
        })
        editor.addEventListener("input", event => {
            // A deletion done through insertText arrives without data.
            if (event.inputType !== "insertText" || (event.data ?? "") !== "") return
            dropEmptyCodes()
            for (const block of editor.querySelectorAll("p")) block.normalize()
            blockStart()
        })
        </script>`)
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

async function openEditor(id = "editor") {
    await session.config(
        {
            v: "mode editorvisual",
            c: "vim.operator_start c",
            d: "vim.operator_start d",
            i: "mode insert",
            x: "vim.delete_under_caret",
            D: "vim.delete_to_line_end",
            C: "composite vim.delete_to_line_end ; mode insert",
        },
        { inputmodeblockunmapped: "true" },
    )
    await session.open(url, id)
}

const caretIn = () => session.execute<[string, number]>(`
    const selection = document.getSelection()
    const node = selection.anchorNode
    return [node ? node.textContent : null, selection.anchorOffset]
`)

const waitForCaret = async (expected: [string, number]) => {
    await session.waitFor(`caret ${JSON.stringify(expected)}`, async () =>
        JSON.stringify(await caretIn()) === JSON.stringify(expected))
    expect(await caretIn()).toEqual(expected)
}

const paragraph = (index: number) => session.execute<string>(
    `return [...document.querySelectorAll("#editor p")][${index}].outerHTML`)

const waitForParagraph = async (index: number, expected: string) => {
    await session.waitFor(`paragraph ${index} to become ${expected}`, async () =>
        (await paragraph(index)) === expected)
    expect(await paragraph(index)).toBe(expected)
}

const startOperator = async (key: "c" | "d") => {
    await session.press(key)
    await session.waitForMode("editoroperator")
}

test("ci` puts the caret at the change start between two code spans", async () => {
    await openEditor()
    await session.execute(`
        const text = document.querySelector("#editor p").firstChild
        document.getSelection().setBaseAndExtent(text, 0, text, 0)
        return true
    `)
    await startOperator("c")
    await session.press("i", "`")
    await session.waitForMode("insert")
    // The page's own handler left the caret after the merged run -
    // just before the second code span; Vim's change start is where
    // the first span's text began.
    await waitForCaret(["abcd", 2])
    await session.press("X")
    await waitForParagraph(0, "<p>abXcd<code>two</code>ef</p>")
})

test("ci` puts the caret at the change start before the line's end", async () => {
    await openEditor()
    await session.execute(`
        const paragraph = [...document.querySelectorAll("#editor p")][1]
        const text = paragraph.firstChild
        document.getSelection().setBaseAndExtent(text, 0, text, 0)
        return true
    `)
    await startOperator("c")
    await session.press("i", "`")
    await session.waitForMode("insert")
    // The page's own handler left the caret at the end of the line.
    await waitForCaret(["solotail", 4])
    await session.press("Y")
    await waitForParagraph(1, "<p>soloYtail</p>")
})

test("visual c keeps the caret at the selection's start", async () => {
    await openEditor()
    await session.execute(`
        const text = document.querySelector("#editor p").firstChild
        document.getSelection().setBaseAndExtent(text, 0, text, 0)
        return true
    `)
    await session.press("v")
    await session.waitForMode("editorvisual")
    await session.press("l", "l", "l", "l", "l")
    await session.press("c")
    await session.waitForMode("insert")
    // The selection covered "ab" and the first span's text; the page
    // merged what was left and put the caret after it.
    await waitForCaret(["cd", 0])
    await session.press("X")
    await waitForParagraph(0, "<p>Xcd<code>two</code>ef</p>")
})

test("D keeps the caret at the deletion start when the page resets it", async () => {
    await openEditor()
    await session.execute(`
        const text = document.querySelector("#editor p").firstChild
        document.getSelection().setBaseAndExtent(text, 2, text, 2)
        return true
    `)
    await session.press("D")
    // The page's input handler dropped the caret at the block start.
    await waitForCaret(["ab", 2])
    await session.press("i")
    await session.waitForMode("insert")
    await session.press("X")
    await waitForParagraph(0, "<p>abX</p>")
})

test("C keeps the caret at the deletion start for the replacement", async () => {
    await openEditor()
    await session.execute(`
        const text = document.querySelector("#editor p").firstChild
        document.getSelection().setBaseAndExtent(text, 2, text, 2)
        return true
    `)
    await session.press("C")
    await session.waitForMode("insert")
    await waitForCaret(["ab", 2])
    await session.press("N", "E", "W")
    await waitForParagraph(0, "<p>abNEW</p>")
})

test("x keeps the caret on the character that follows when the page resets it", async () => {
    await openEditor()
    await session.execute(`
        const code = document.querySelector("#editor code").firstChild
        document.getSelection().setBaseAndExtent(code, 0, code, 0)
        return true
    `)
    await session.press("x")
    await session.waitForMode("input")
    // "o" of "one" is gone; the caret stays before "n", in the span.
    await waitForCaret(["ne", 0])
    await session.press("i")
    await session.waitForMode("insert")
    await session.press("X")
    await waitForParagraph(0, "<p>ab<code>Xne</code>cd<code>two</code>ef</p>")
})

test("dd leaves the caret at the start of the following line", async () => {
    await openEditor("sections")
    await session.execute(`
        const text = [...document.querySelectorAll("#sections p")][1].firstChild
        document.getSelection().setBaseAndExtent(text, 0, text, 0)
        return true
    `)
    await startOperator("d")
    await session.press("d")
    await session.waitForMode("input")
    await session.waitFor("the line to be deleted", async () =>
        (await session.html("sections")) === "<p>first</p><p>third</p>")
    expect(await session.html("sections")).toBe("<p>first</p><p>third</p>")
    expect(await caretIn()).toEqual(["third", 0])
})
