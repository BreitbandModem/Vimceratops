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
import { resetSettings, settings } from "../src/settings"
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
    resetSettings()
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

test("O above an empty paragraph keeps the opened line immediately above the caret", async () => {
    settings.openLineNewline = "paragraph"
    const editor = rich("<p>alpha</p><p></p><p>beta</p>")
    const blocks = [...editor.querySelectorAll("p")]
    const beta = blocks[2]
    caretAt(beta.firstChild!, 0)
    editor.addEventListener("keydown", event => {
        if (event.key !== "Enter" || event.shiftKey) return
        event.preventDefault()
        setTimeout(() => {
            const selection = document.getSelection()!
            const focus = selection.focusNode!
            const element = focus.nodeType === Node.ELEMENT_NODE
                ? focus as HTMLElement
                : focus.parentElement!
            const block = element.closest("p")!
            const opened = document.createElement("p")
            block.after(opened)
            selection.setBaseAndExtent(opened, 0, opened, 0)
        }, 0)
    })

    expect(await openLineRich(editor, true)).toBe(true)
    expect(paragraphs(editor)).toEqual(["alpha", "", "", "beta"])
    const focus = document.getSelection()!.focusNode!
    const caretParagraph = (focus.nodeType === Node.ELEMENT_NODE
        ? focus as HTMLElement
        : focus.parentElement!.closest("p"))!
    expect([...editor.querySelectorAll("p")].indexOf(caretParagraph)).toBe(2)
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
