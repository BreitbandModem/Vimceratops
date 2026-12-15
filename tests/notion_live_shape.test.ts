/// <reference types="jest" />
/** Real Notion DOM shape: body blocks live in virtualised wrapper divs with
 * an empty inline sibling per block and a separate title leaf outside the
 * page body. The shared line model and cross-block motions must see only the
 * body leaves in document order. */
(globalThis as any).__VIM_EXTENSION_TEST__ = false

import { RichAdapter } from "../src/editor/rich"
import { RichState, readModel } from "../src/editor/rich_state"
import {
    blockCaret,
    caretEditor,
    editorBlocks,
    editorLines,
    lineIndexAt,
    multiBlockContainer,
} from "../src/vim/dom/model"
import {
    caretAt,
    installContentEditable,
    installExecCommand,
    installSelectionModify,
    removeContentEditable,
    removeExecCommand,
    removeSelectionModify,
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
    document.getSelection()?.removeAllRanges()
    document.body.innerHTML = ""
})

function rowsMarkup(entries: Array<[string, string]>): string {
    return entries.map(([id, text], index) => `
        <div data-virtual-item-slot="true">
            <div data-index="${index}">
                <div data-block-id="${id}" class="notion-selectable notion-text-block">
                    <div><div><div><div class="x78zum5">
                        <div contenteditable="true" data-content-editable-leaf="true"
                            data-leaf="${id}">${text}</div>
                        <div></div>
                    </div></div></div></div>
                </div>
            </div>
        </div>`).join("")
}

function realNotionPage(entries: Array<[string, string]> = [
    ["a", "alpha beta.gamma delta epsilon"],
    ["b", "second line"],
    ["c", "third line"],
]) {
    document.body.innerHTML = `
        <div class="whenContentEditable" contenteditable="true" role="editor">
            <div data-block-id="title-block" class="notion-selectable notion-page-block">
                <h1 contenteditable="true" data-content-editable-leaf="true"
                    aria-roledescription="page title" placeholder="New page"></h1>
            </div>
            <div class="notion-page-content">
                <div id="rows">${rowsMarkup(entries)}</div>
            </div>
        </div>`
    const rows = document.getElementById("rows")!
    const leaves = entries.map(([id]) =>
        document.querySelector<HTMLElement>(`[data-leaf="${id}"]`)!)
    return { rows, leaves }
}

test("real Notion virtual wrappers resolve to the page body's leaf blocks", () => {
    const { rows, leaves } = realNotionPage()
    caretAt(leaves[0].firstChild!, 0)

    expect(multiBlockContainer(leaves[0])).toBe(rows)
    expect(caretEditor(leaves[0])).toBe(rows)
    // The marked leaves win over the empty relative-position sibling divs
    // and the title leaf outside the page content.
    expect(editorBlocks(rows)).toEqual(leaves)

    const state = new RichState(leaves[0])
    expect(state.root).toBe(rows)
    expect(state.multiRoot).toBe(true)
    expect(state.lineBlocks).toEqual(leaves)
    const model = readModel(state)!
    expect(model.lines).toEqual([
        "alpha beta.gamma delta epsilon",
        "second line",
        "third line",
    ])
    expect(model.caret).toEqual({ line: 0, column: 0 })
})

test("cross-block word and line motions use the shared leaf table", () => {
    const { rows, leaves } = realNotionPage()
    const position = () => {
        const host = caretEditor(leaves[0])!
        const caret = blockCaret(host)!
        const lines = editorLines(host)
        const index = lineIndexAt(lines, caret.block, caret.textOffset)
        return { line: index, column: caret.textOffset - lines[index].start }
    }

    // w from the end of a leaf crosses into the next leaf at offset zero,
    // instead of stopping at the first leaf's last character.
    const epsilon = "alpha beta.gamma delta epsilon".indexOf("epsilon")
    caretAt(leaves[0].firstChild!, epsilon)
    const adapter = new RichAdapter(leaves[0])
    expect(adapter.move("forward_word", 1, false)).toBe(true)
    expect(position()).toEqual({ line: 1, column: 0 })

    // j/k use the model when browser line motion crosses separate leaves.
    caretAt(leaves[0].firstChild!, 0)
    const lineAdapter = new RichAdapter(leaves[0])
    expect(lineAdapter.move("next_line", 1, false)).toBe(true)
    expect(position()).toEqual({ line: 1, column: 0 })
    expect(lines(rows)[1]).toBe("second line")

    // Characterwise visual j extends from the anchor leaf into the next one
    // rather than collapsing at the next leaf's edge.
    caretAt(leaves[0].firstChild!, 0)
    const visualAdapter = new RichAdapter(leaves[0])
    expect(visualAdapter.move("next_line", 1, true)).toBe(true)
    const selection = document.getSelection()!
    expect(selection.isCollapsed).toBe(false)
    expect(selection.anchorNode).toBe(leaves[0].firstChild)
    expect(selection.anchorOffset).toBe(0)
    expect(blocksPosition(selection.focusNode!, selection.focusOffset)).toEqual({
        leaf: 1,
        column: 0,
    })
})

test("line blocks refresh after Notion replaces rendered block leaves", () => {
    const { rows, leaves } = realNotionPage()
    const outer = document.querySelector<HTMLElement>(".whenContentEditable")!
    caretAt(leaves[0].firstChild!, 0)
    // The extension caches its adapter on the stable editing root while
    // Notion can replace every block leaf inside it after a reset/edit.
    const adapter = new RichAdapter(outer)
    expect(adapter.move("forward_char", 1, false)).toBe(true)

    rows.innerHTML = rowsMarkup([
        ["a", "alpha beta gamma"],
        ["b", "second line"],
        ["c", "third line"],
    ])
    const replacement = ["a", "b", "c"].map(id =>
        document.querySelector<HTMLElement>(`[data-leaf="${id}"]`)!)
    caretAt(replacement[0].firstChild!, 0)
    expect(adapter.move("next_line", 1, false)).toBe(true)
    expect(selectionPosition(replacement)).toEqual({ leaf: 1, column: 0 })
})

function selectionPosition(
    leaves: HTMLElement[],
): { leaf: number; column: number } {
    const selection = document.getSelection()!
    const node = selection.focusNode!
    const element = node.nodeType === Node.ELEMENT_NODE
        ? node as HTMLElement
        : node.parentElement!
    const leaf = element.closest<HTMLElement>(
        '[data-content-editable-leaf="true"]')!
    let column = selection.focusOffset
    if (node.nodeType !== Node.TEXT_NODE) {
        const range = document.createRange()
        range.selectNodeContents(leaf)
        range.setEnd(node, selection.focusOffset)
        column = range.toString().length
    }
    return { leaf: leaves.indexOf(leaf), column }
}

test("Notion title and first body block navigate vertically with j and k", () => {
    const { leaves } = realNotionPage()
    const title = document.querySelector<HTMLElement>(
        '[aria-roledescription="page title"]')!
    title.textContent = "Page title"
    const outer = document.querySelector<HTMLElement>(".whenContentEditable")!
    const rows = document.getElementById("rows")!
    // jsdom's helper only marks the attribute owner editable; a real browser
    // inherits isContentEditable into the rows wrapper as well.
    Object.defineProperty(rows, "isContentEditable", { value: true })
    caretAt(title.firstChild!, 2)

    const adapter = new RichAdapter(outer)
    expect(adapter.move("next_line", 1, false)).toBe(true)
    expect(selectionPosition(leaves)).toEqual({ leaf: 0, column: 2 })

    caretAt(leaves[0].firstChild!, 2)
    expect(adapter.move("previous_line", 1, false)).toBe(true)
    const selection = document.getSelection()!
    expect(selection.focusNode?.parentElement?.closest(
        '[aria-roledescription="page title"]')).not.toBeNull()
    expect(selection.focusOffset).toBe(2)
})

test("paragraph operator motion extends across wrapped blocks instead of collapsing", () => {
    const { leaves } = realNotionPage([
        ["a", "alpha beta"],
        ["b", ""],
        ["c", "second line"],
        ["d", "third line"],
    ])
    caretAt(leaves[0].firstChild!, 0)
    const adapter = new RichAdapter(leaves[0])
    expect(adapter.move("next_paragraph", 1, true)).toBe(true)
    const selection = document.getSelection()!
    expect(selection.isCollapsed).toBe(false)
    expect(selection.anchorNode).toBe(leaves[0].firstChild)
    expect(selection.anchorOffset).toBe(0)
    expect(blocksPosition(selection.focusNode!, selection.focusOffset)).toEqual({
        leaf: 1,
        column: 0,
    })
})

function lines(root: HTMLElement): string[] {
    return editorLines(root).map(line => line.text)
}

function blocksPosition(node: Node, offset: number) {
    let element = node.nodeType === Node.ELEMENT_NODE
        ? node as HTMLElement
        : node.parentElement!
    const leaf = element.closest<HTMLElement>('[data-content-editable-leaf="true"]')!
    const leaves = Array.from(document.querySelectorAll<HTMLElement>(
        '.notion-page-content [data-content-editable-leaf="true"]'))
    let column = 0
    if (node.nodeType === Node.TEXT_NODE) column = offset
    else {
        const range = document.createRange()
        range.selectNodeContents(leaf)
        range.setEnd(node, offset)
        column = range.toString().length
    }
    return { leaf: leaves.indexOf(leaf), column }
}
