/// <reference types="jest" />
/** Focused coverage for rich line-level operations: linewise visual put,
 * whole-line deletes, clear/open/put and list-indent ordering. */
(globalThis as any).__VIM_EXTENSION_TEST__ = false

import { RichState, readModel } from "../src/editor/rich_state"
import {
    clearLine,
    deleteLine,
    indent,
    openLine,
    put,
    replaceSelection,
} from "../src/editor/rich_lines"
import {
    caretAt,
    installContentEditable,
    installExecCommand,
    installSelectionModify,
    removeContentEditable,
    removeExecCommand,
    removeSelectionModify,
    rich,
} from "./test_helpers"

beforeEach(() => {
    installContentEditable()
    installExecCommand()
    installSelectionModify()
})
afterEach(() => {
    removeContentEditable()
    removeExecCommand()
    removeSelectionModify()
    document.body.innerHTML = ""
})

const paragraphs = (editor: HTMLElement) =>
    [...editor.querySelectorAll("p")].map(p => p.textContent)

test("a charwise register over selected lines becomes the first line", async () => {
    const editor = rich("<p>one</p><p>two</p><p>three</p>")
    const state = new RichState(editor)
    caretAt(editor.querySelector("p").firstChild, 0)
    state.lineSelection = { anchor: 0, head: 1, reversed: false }

    const result = await replaceSelection(state, "NEW", false)
    expect(result.ok).toBe(true)
    expect(paragraphs(editor)).toEqual(["NEW", "three"])
})

test("a linewise register replaces the whole selected lines", async () => {
    const editor = rich("<p>one</p><p>two</p><p>three</p>")
    const state = new RichState(editor)
    caretAt(editor.querySelector("p").firstChild, 0)
    state.lineSelection = { anchor: 0, head: 1, reversed: false }

    const result = await replaceSelection(state, "NEW\n", true)
    expect(result.ok).toBe(true)
    expect(paragraphs(editor)).toEqual(["NEW", "three"])
})

test("a linewise register over the only line keeps its block", async () => {
    const editor = rich("<p>only</p>")
    const state = new RichState(editor)
    caretAt(editor.querySelector("p").firstChild, 0)
    state.lineSelection = { anchor: 0, head: 0, reversed: false }

    expect((await replaceSelection(state, "NEW\n", true)).ok).toBe(true)
    expect(paragraphs(editor)).toEqual(["NEW"])
})

test("deleteLine removes a whole block and reports it", async () => {
    const editor = rich("<p>one</p><p>two</p><p>three</p>")
    const state = new RichState(editor)
    caretAt(editor.querySelectorAll("p")[1].firstChild, 1)

    const result = await deleteLine(state, 1)
    expect(result).toMatchObject({ ok: true, text: "two\n" })
    expect(paragraphs(editor)).toEqual(["one", "three"])
})

test("deleteLine drops an emptied block recreated by the page", async () => {
    const editor = rich("<p>one</p><p>two</p><p>three</p>")
    const state = new RichState(editor)
    caretAt(editor.querySelectorAll("p")[0].firstChild, 0)
    editor.addEventListener("keydown", event => {
        if ((event as KeyboardEvent).key !== "Backspace") return
        event.preventDefault()
        editor.innerHTML = "<p><br></p><p>two</p><p>three</p>"
    })

    const result = await deleteLine(state, 1)
    expect(result).toMatchObject({ ok: true, text: "one\n" })
    expect(paragraphs(editor)).toEqual(["two", "three"])
})

test("deleteLine removes only a hard-break line inside a block", async () => {
    const editor = rich("<p>first<br>second</p>")
    const state = new RichState(editor)
    const second = editor.querySelector("p").lastChild
    caretAt(second, 2)

    const result = await deleteLine(state, 1)
    expect(result).toMatchObject({ ok: true, text: "second\n" })
    expect(editor.querySelector("p").textContent).toBe("first")
})

test("clearLine empties the text but keeps the block", async () => {
    const editor = rich("<p>one</p><p>two</p>")
    const state = new RichState(editor)
    caretAt(editor.querySelector("p").firstChild, 1)

    const result = await clearLine(state)
    expect(result).toMatchObject({ ok: true, text: "one\n" })
    expect(paragraphs(editor)).toEqual(["", "two"])
})

test("openLine below and above creates a new block", async () => {
    const editor = rich("<p>one</p>")
    const state = new RichState(editor)
    caretAt(editor.querySelector("p").firstChild, 0)

    expect((await openLine(state, "below")).ok).toBe(true)
    expect(paragraphs(editor)).toEqual(["one", ""])

    caretAt(editor.querySelector("p").firstChild, 0)
    expect((await openLine(state, "above")).ok).toBe(true)
    expect(paragraphs(editor)).toEqual(["", "one", ""])
})

test("put inserts charwise at the caret and linewise as a new line", async () => {
    const editor = rich("<p>ac</p>")
    const state = new RichState(editor)
    caretAt(editor.querySelector("p").firstChild, 1)

    expect((await put(state, "b", false, false)).ok).toBe(true)
    expect(paragraphs(editor)).toEqual(["abc"])

    const linewise = await put(state, "NEW\n", true, true)
    expect(linewise.ok).toBe(true)
    expect(paragraphs(editor)).toEqual(["abc", "NEW"])
})

test("indent runs bottom-up and outdent top-down", async () => {
    const editor = rich(
        '<ul><li id="m1">one</li><li id="m2">two</li><li id="m3">three</li></ul>',
    )
    const state = new RichState(editor)
    caretAt(editor.querySelector("#m1").firstChild, 0)
    state.lineSelection = { anchor: 0, head: 2, reversed: false }

    const order: string[] = []
    const listener = (event: KeyboardEvent) => {
        if (event.key !== "Tab") return
        const node = document.getSelection()?.focusNode
        const li = (node?.nodeType === Node.ELEMENT_NODE
            ? node as Element
            : node?.parentElement)?.closest("li")
        if (li?.id) order.push(li.id)
        event.preventDefault()
    }
    document.addEventListener("keydown", listener)
    try {
        expect((await indent(state, 1, true)).ok).toBe(true)
        expect(order).toEqual(["m3", "m2", "m1"])

        order.length = 0
        state.lineSelection = { anchor: 0, head: 2, reversed: false }
        expect((await indent(state, -1, true)).ok).toBe(true)
        expect(order).toEqual(["m1", "m2", "m3"])
    } finally {
        document.removeEventListener("keydown", listener)
    }
})

test("readModel sees the line table after open/put operations", async () => {
    const editor = rich("<p>one</p>")
    const state = new RichState(editor)
    caretAt(editor.querySelector("p").firstChild, 0)
    await openLine(state, "below")
    expect(readModel(state)!.lines).toEqual(["one", ""])
})
