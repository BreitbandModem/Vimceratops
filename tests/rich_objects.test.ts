/// <reference types="jest" />
/** Focused coverage for rich structural objects: code spans, paragraphs,
 * the literal-backtick precedence and Docs' text-level endpoints. */
(globalThis as any).__VIM_EXTENSION_TEST__ = false

import { RichAdapter } from "../src/editor/rich"
import {
    visual_around_paragraph,
    visual_inside_paragraph,
    visualBackticksAfterCaret,
    visualBackticksOnCaret,
} from "../src/editor/rich_objects"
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

const selected = () => document.getSelection()!.toString()

test("a code span under the caret selects its contents or the element", () => {
    const editor = rich("<p>see <code>let x</code> now</p>")
    const code = editor.querySelector("code").firstChild
    caretAt(code, 2)

    expect(visualBackticksOnCaret(editor, false)).toBe(true)
    expect(selected()).toBe("let x")
    expect(visualBackticksOnCaret(editor, true)).toBe(true)
    expect(selected()).toBe("let x")
})

test("recognizes Notion's inline-code container as a code span", () => {
    document.body.innerHTML =
        '<div contenteditable="true" id="editor">' +
        '<div data-block-id="a"><div contenteditable="true" data-content-editable-leaf="true" id="leaf">say ' +
        '<div class="notion-inline-code-container firefox"><span>some words</span></div>' +
        ' end</div></div></div>'
    const editor = document.getElementById("editor")!
    const text = editor.querySelector("span")!.firstChild!
    caretAt(text, 2)

    expect(visualBackticksOnCaret(editor, false)).toBe(true)
    expect(selected()).toBe("some words")
    expect(visualBackticksOnCaret(editor, true)).toBe(true)
    expect(selected()).toBe("some words")

    const adapter = new RichAdapter(editor)
    caretAt(text, 2)
    expect(adapter.selectObject("code_span", false)).toBe(true)
    expect(selected()).toBe("some words")
})

test("a code span later on the line is found from before it", () => {
    const editor = rich("<p>see <code>let x</code> now</p>")
    caretAt(editor.querySelector("p").firstChild, 0)

    expect(visualBackticksOnCaret(editor, false)).toBe(false)
    expect(visualBackticksAfterCaret(editor, false)).toBe(true)
    expect(selected()).toBe("let x")
})

test("a literal backtick pair wins over a code span further along", () => {
    const editor = rich(
        "<p>tick `lit` mid <code>code</code> end</p>",
    )
    caretAt(editor.querySelector("p").firstChild, 0)
    const adapter = new RichAdapter(editor)

    expect(adapter.selectObject("code_span", false)).toBe(true)
    expect(selected()).toBe("lit")
})

test("a structural paragraph selects the block's own text", () => {
    const editor = rich("<p>alpha</p><p>beta</p><p><br></p><p>gamma</p>")
    caretAt(editor.querySelector("p").firstChild, 1)

    expect(visual_inside_paragraph(editor, false)).toBe(true)
    expect(selected()).toBe("alpha")
    expect(visual_around_paragraph(editor, false)).toBe(true)
    expect(selected()).toContain("alpha")
})

test("a paragraph with a hard break keeps both soft lines", () => {
    const editor = rich("<p>first<br>second</p><p>next</p>")
    const text = editor.querySelector("p").firstChild
    caretAt(text, 2)

    expect(visual_inside_paragraph(editor, false)).toBe(true)
    expect(selected()).toContain("first")
    expect(selected()).toContain("second")
})

test("Docs key-only endpoints stay text nodes, never element boundaries", () => {
    const editor = rich("<p>alpha</p><p>beta</p>")
    caretAt(editor.querySelector("p").firstChild, 1)

    expect(visual_inside_paragraph(editor, false, true)).toBe(true)
    const range = document.getSelection()!.getRangeAt(0)
    expect(range.startContainer.nodeType).toBe(Node.TEXT_NODE)
    expect(range.endContainer.nodeType).toBe(Node.TEXT_NODE)
    expect(selected()).toBe("alpha")
})
