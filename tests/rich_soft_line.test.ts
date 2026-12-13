/// <reference types="jest" />
/** Focused coverage for the rich soft-line promotion recipe. */
(globalThis as any).__VIM_EXTENSION_TEST__ = false

import {
    canPromoteSoftLine,
    promoteSoftLine,
} from "../src/editor/rich_soft_line"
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

test("an ordinary block is not a soft line", async () => {
    const editor = rich("<p>one</p>")
    caretAt(editor.querySelector("p").firstChild, 0)

    expect(canPromoteSoftLine(editor)).toBe(false)
    expect(await promoteSoftLine(editor)).toBe(false)
})

test("a blank soft line on the pushed-down line becomes a block boundary", async () => {
    const editor = rich("<p>one<br><br>two</p>")
    const two = [...editor.querySelector("p").childNodes]
        .find(node => node.nodeType === Node.TEXT_NODE && node.textContent === "two")!
    caretAt(two, 0)

    expect(canPromoteSoftLine(editor)).toBe(true)
    expect(await promoteSoftLine(editor)).toBe(true)
    const blocks = [...editor.querySelectorAll("p")]
    expect(blocks).toHaveLength(2)
    expect(blocks[0].textContent).toBe("one")
    expect(blocks[1].textContent).toBe("two")
})
