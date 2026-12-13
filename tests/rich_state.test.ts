/// <reference types="jest" />
/** Focused coverage for the rich projection: state roots, multi-root line
 * tables, line-selection persistence and the token/atom predicate. */
(globalThis as any).__VIM_EXTENSION_TEST__ = false

import { RichState, readModel, selectedAtom } from "../src/editor/rich_state"
import {
    caretAt,
    installContentEditable,
    installExecCommand,
    removeContentEditable,
    removeExecCommand,
    rich,
} from "./test_helpers"

beforeEach(() => {
    installContentEditable()
    installExecCommand()
})
afterEach(() => {
    removeContentEditable()
    removeExecCommand()
    document.body.innerHTML = ""
})

function notionBlocks(): HTMLElement[] {
    document.body.innerHTML = `
        <div id="blocks">
            <div data-block-id="a"><div contenteditable="true" data-content-editable-leaf="true">one</div></div>
            <div data-block-id="b"><div contenteditable="true" data-content-editable-leaf="true">two two</div></div>
            <div data-block-id="c"><div contenteditable="true" data-content-editable-leaf="true">three</div></div>
        </div>`
    return [...document.querySelectorAll<HTMLElement>(
        '[data-content-editable-leaf="true"]')]
}

test("a single contenteditable owns its own line state", () => {
    const editor = rich("<p>alpha</p><p>beta</p>")
    const state = new RichState(editor)
    expect(state.root).toBe(editor)
    expect(state.multiRoot).toBe(false)
    expect(state.lineBlocks).toBeNull()

    caretAt(editor.querySelector("p").firstChild, 2)
    const model = readModel(state)!
    expect(model.lines).toEqual(["alpha", "beta"])
    expect(model.caret).toEqual({ line: 0, column: 2 })
    expect(state.linesCache.map(line => line.text))
        .toEqual(["alpha", "beta"])
})

test("Notion's separate leaves share one editing root and line table", () => {
    const leaves = notionBlocks()
    const first = new RichState(leaves[0])
    expect(first.root).toBe(document.getElementById("blocks"))
    expect(first.multiRoot).toBe(true)
    expect(first.lineBlocks).toHaveLength(3)

    caretAt(leaves[1].firstChild, 4)
    const model = readModel(first)!
    expect(model.lines).toEqual(["one", "two two", "three"])
    expect(model.caret).toEqual({ line: 1, column: 4 })

    // A fresh adapter for another leaf must see the same line selection.
    first.lineSelection = { anchor: 0, head: 2, reversed: false }
    const second = new RichState(leaves[2])
    expect(second.lineSelection).toEqual({
        anchor: 0,
        head: 2,
        reversed: false,
    })
    expect(readModel(second)!.selectionShape()).toBe("line")
})

test("a line selection clamps to the current line table", () => {
    const editor = rich("<p>one</p><p>two</p>")
    const state = new RichState(editor)
    state.lineSelection = { anchor: 0, head: 9, reversed: true }
    caretAt(editor.querySelector("p").firstChild, 0)

    const model = readModel(state)!
    expect(model.selectionKind).toBe("line")
    expect(model.anchor.line).toBe(0)
    expect(model.head.line).toBe(1)
    expect(model.lineReversed).toBe(true)
})

test("a pill is an atom only when the selection covers its token", () => {
    const editor = rich(
        '<p>run <span role="listitem">@user<span contenteditable="false">×</span></span> now</p>',
    )
    const atom = editor.querySelector<HTMLElement>('[role="listitem"]')!
    const range = document.createRange()
    range.selectNodeContents(atom)
    expect(selectedAtom(editor, range)).toBe(atom)

    const partial = document.createRange()
    partial.setStart(atom.firstChild, 1)
    partial.setEnd(atom.firstChild, 3)
    expect(selectedAtom(editor, partial)).toBeNull()
})

test("a multi-word or quoted pill is not treated as one token", () => {
    for (const text of ["@user name", '@"user"']) {
        const editor = rich(
            `<p>run <span role="listitem">${text}</span> now</p>`,
        )
        const atom = editor.querySelector<HTMLElement>('[role="listitem"]')!
        const range = document.createRange()
        range.selectNodeContents(atom)
        expect(selectedAtom(editor, range)).toBeNull()
    }
})
