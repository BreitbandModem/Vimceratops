/// <reference types="jest" />
/** Focused coverage for the rich write primitives: range replacement,
 * character/line deletes, the selection delete and token/atom removal. */
(globalThis as any).__VIM_EXTENSION_TEST__ = false

import { RichState, readModel } from "../src/editor/rich_state"
import {
    deleteChars,
    deleteSelection,
    deleteToLineEnd,
    replaceChar,
    replaceRange,
} from "../src/editor/rich_writes"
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

const text = (editor: HTMLElement) => editor.textContent

test("replaceRange replaces a character range", async () => {
    const editor = rich("<p>alpha beta</p>")
    const node = editor.querySelector("p").firstChild
    caretAt(node, 0)
    const state = new RichState(editor)
    const model = readModel(state)!

    expect(await replaceRange(
        state,
        model.point(0),
        model.point(5),
        "X",
    )).toBe(true)
    expect(text(editor)).toBe("X beta")
})

test("deleteChars removes up to the line end and reports the register", async () => {
    const editor = rich("<p>abcdef</p>")
    caretAt(editor.querySelector("p").firstChild, 1)
    const state = new RichState(editor)

    const result = await deleteChars(state, 2)
    expect(result).toMatchObject({ ok: true, text: "bc" })
    expect(text(editor)).toBe("adef")
    expect(readModel(state)!.caret).toEqual({ line: 0, column: 1 })
})

test("deleteToLineEnd removes the rest of the line only", async () => {
    const editor = rich("<p>abcdef</p>")
    caretAt(editor.querySelector("p").firstChild, 1)
    const state = new RichState(editor)

    const result = await deleteToLineEnd(state)
    expect(result).toMatchObject({ ok: true, text: "bcdef" })
    expect(text(editor)).toBe("a")
})

test("replaceChar replaces the character under the caret", async () => {
    const editor = rich("<p>abc</p>")
    caretAt(editor.querySelector("p").firstChild, 1)
    const state = new RichState(editor)

    expect((await replaceChar(state, "X", 1)).ok).toBe(true)
    expect(text(editor)).toBe("aXc")
    expect(readModel(state)!.caret).toEqual({ line: 0, column: 2 })
})

test("deleteSelection deletes a characterwise range in either direction", async () => {
    for (const [anchor, focus] of [[1, 3], [3, 1]]) {
        document.body.innerHTML = ""
        const editor = rich("<p>abcdef</p>")
        const node = editor.querySelector("p").firstChild
        document.getSelection()!.setBaseAndExtent(node, anchor, node, focus)
        const state = new RichState(editor)

        const result = await deleteSelection(state, false)
        expect(result).toMatchObject({ ok: true, text: "bc" })
        expect(text(editor)).toBe("adef")
    }
})

test("deleteSelection removes whole lines linewise", async () => {
    const editor = rich("<p>one</p><p>two</p><p>three</p>")
    const state = new RichState(editor)
    caretAt(editor.querySelectorAll("p")[1].firstChild, 1)
    state.lineSelection = { anchor: 1, head: 1, reversed: false }

    const result = await deleteSelection(state, true)
    expect(result).toMatchObject({ ok: true, text: "two\n" })
    const lines = [...editor.querySelectorAll("p")].map(p => p.textContent)
    expect(lines).toEqual(["one", "three"])
    expect(state.lineSelection).toBeNull()
})

test("linewise delete drops the extra empty block when the page replaces its nodes", async () => {
    const editor = rich("<p>one</p><p>two</p><p>three</p>")
    const state = new RichState(editor)
    caretAt(editor.querySelectorAll("p")[0].firstChild, 0)
    state.lineSelection = { anchor: 0, head: 1, reversed: false }
    editor.addEventListener("keydown", event => {
        if ((event as KeyboardEvent).key !== "Backspace") return
        event.preventDefault()
        // A model-owned editor can recreate the paragraph elements and
        // leave an emptied first block behind.
        editor.innerHTML = "<p><br></p><p>three</p>"
    })

    const result = await deleteSelection(state, true)
    expect(result).toMatchObject({ ok: true, text: "one\ntwo\n" })
    expect([...editor.querySelectorAll("p")].map(p => p.textContent))
        .toEqual(["three"])
})

test("deleteSelection removes a token/atom pill as one unit", async () => {
    const editor = rich(
        '<p>run <span role="listitem">@user<span contenteditable="false">×</span></span></p>',
    )
    const atom = editor.querySelector<HTMLElement>('[role="listitem"]')!
    const range = document.createRange()
    range.selectNodeContents(atom)
    document.getSelection().removeAllRanges()
    document.getSelection().addRange(range)
    const state = new RichState(editor)

    const result = await deleteSelection(state, false)
    expect(result.ok).toBe(true)
    expect(atom.isConnected && atom.textContent).toBeFalsy()
})
