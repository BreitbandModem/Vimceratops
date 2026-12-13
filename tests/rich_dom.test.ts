/// <reference types="jest" />
/** Focused coverage for the page-native rich recipes: unit selection,
 * open-line and linewise put, and the settle probe. */
(globalThis as any).__VIM_EXTENSION_TEST__ = false

import {
    openLineRich,
    putRichLinewise,
    selectUnitContent,
    waitForEdit,
} from "../src/editor/rich_dom"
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

test("selectUnitContent selects a list item's whole content", () => {
    const editor = rich('<ul><li id="item">one two</li></ul>')
    const item = editor.querySelector<HTMLElement>("#item")!

    selectUnitContent(editor, item)
    expect(document.getSelection()!.toString()).toBe("one two")
})

test("openLineRich below creates a block after the caret line", async () => {
    const editor = rich("<p>one</p>")
    caretAt(editor.querySelector("p").firstChild, 0)

    expect(await openLineRich(editor, false)).toBe(true)
    expect(paragraphs(editor)).toEqual(["one", ""])
})

test("openLineRich above creates a block before the caret line", async () => {
    const editor = rich("<p>one</p>")
    caretAt(editor.querySelector("p").firstChild, 0)

    expect(await openLineRich(editor, true)).toBe(true)
    expect(paragraphs(editor)).toEqual(["", "one"])
})

test("putRichLinewise opens one block per register line", async () => {
    const editor = rich("<p>one</p>")
    caretAt(editor.querySelector("p").firstChild, 0)

    expect(await putRichLinewise(editor, "two\nthree\n", false)).toBe(true)
    expect(paragraphs(editor)).toEqual(["one", "two", "three"])
})

test("waitForEdit reports whether the page changed the DOM", async () => {
    const editor = rich("<p>one</p>")
    expect(await waitForEdit(editor, editor.innerHTML, false, 0)).toBe(false)

    editor.innerHTML = "<p>two</p>"
    expect(await waitForEdit(editor, "<p>one</p>", false, 0)).toBe(true)
})
