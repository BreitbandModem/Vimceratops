/** Vim's >> and << list indent/outdent, and the visual >/< forms that
 * act on every line the selection spans. */

import {
    blockBoundary,
    caretEditor,
    editorBlocks,
    editorLines,
    lineUnitFor,
} from "./dom/model"
import {
    dispatchSyntheticKey,
} from "./dom/keys"
import {
    lineSelectionBounds,
    lineSelectionFor,
} from "./visual"

import { isDomEditor } from "./native_selection"
/** >> and << (and visual > and <): change the nesting of the list item
 * under the caret by giving the page its own Tab or Shift-Tab, as Jira's
 * editor does interactively. Outside lists, or for pages that ignore
 * the key, decline: inserting tab characters into rich text would be
 * wrong. */
function dispatchListKey(e: HTMLElement, shift: boolean): boolean {
    const selection = e.ownerDocument.getSelection()
    if (!selection?.focusNode || !e.contains(selection.focusNode)) return false
    // Resolve the list item from the caret's DOM point, not the block
    // model: a line that already has a nested list is no longer a leaf
    // block, but the page still needs its own Tab at that caret.
    const focus = selection.focusNode
    const element = focus.nodeType === Node.ELEMENT_NODE
        ? focus as Element
        : focus.parentElement
    const item = element?.closest("li")
    if (!item || item === e || !e.contains(item)) return false
    const html = e.innerHTML
    const consumed = dispatchSyntheticKey(e, "Tab", shift)
    return consumed || e.innerHTML !== html
}

/** >> : nest the list item under the caret one level deeper. */
export const editor_indent = (e: HTMLElement) =>
    !e || !isDomEditor(e) ? false : dispatchListKey(e, false)

/** << : lift the list item under the caret one level out. */
export const editor_outdent = (e: HTMLElement) =>
    !e || !isDomEditor(e) ? false : dispatchListKey(e, true)

/** The blocks a visual selection spans, in document order: the selected
 * line range in linewise mode, or every block from the anchor's to the
 * focus's for a character selection. */
function visualSelectionBlocks(e: HTMLElement): HTMLElement[] {
    const blocks = editorBlocks(e)
    const state = lineSelectionFor(e)
    if (state) {
        const lines = state.lines || editorLines(state.root || caretEditor(e))
        const { first, last } = lineSelectionBounds(state, lines.length)
        const targets: HTMLElement[] = []
        for (let i = first; i <= last; i++) {
            const line = lines[i]
            if (!line) continue
            const unit = lineUnitFor(line.block)
            if (!targets.includes(unit)) targets.push(unit)
        }
        return targets
    }
    const selection = e.ownerDocument.getSelection()
    if (!selection?.anchorNode || !selection.focusNode) return []
    const containing = (node: Node) =>
        blocks.findIndex(block => block === node || block.contains(node))
    const anchor = containing(selection.anchorNode)
    const focus = containing(selection.focusNode)
    if (anchor < 0 || focus < 0) return []
    return blocks.slice(Math.min(anchor, focus), Math.max(anchor, focus) + 1)
}

/** Visual > and < indent every line the selection spans one at a time,
 * collapsing to each line's start so the page's Tab cannot renest the
 * whole selection. Lines are processed bottom-up for indent and
 * top-down for outdent, so restructuring one line does not move the
 * ones still to do; a line the page re-rendered away is skipped. The
 * caret returns to the selection's first line, as in Vim. */
function visualIndent(
    e: HTMLElement,
    shift: boolean,
): boolean | Promise<boolean> {
    if (!e || !isDomEditor(e)) return false
    const targets = visualSelectionBlocks(e)
    if (!targets.length) return false
    const ordered = shift ? targets : targets.slice().reverse()
    return (async () => {
        let changed = false
        for (const block of ordered) {
            if (!block.isConnected || !e.contains(block)) continue
            const selection = e.ownerDocument.getSelection()
            const [node, offset] = blockBoundary(block, false)
            if (!node || !e.contains(node)) continue
            selection.setBaseAndExtent(node, offset, node, offset)
            // Let the page read the collapsed caret before the key arrives.
            await new Promise<void>(resolve => setTimeout(resolve, 0))
            if (dispatchListKey(e, shift)) changed = true
            // Let the page finish any re-render before the next line.
            await new Promise<void>(resolve => setTimeout(resolve, 0))
        }
        const first = targets[0]
        if (first.isConnected && e.contains(first)) {
            const selection = e.ownerDocument.getSelection()
            const [node, offset] = blockBoundary(first, false)
            if (node && e.contains(node))
                selection.setBaseAndExtent(node, offset, node, offset)
        }
        return changed
    })()
}

/** Visual > : indent every selected line. */
export const visual_indent = (e: HTMLElement) => visualIndent(e, false)

/** Visual < : outdent every selected line. */
export const visual_outdent = (e: HTMLElement) => visualIndent(e, true)

/** Visual line > : indent every selected line. */
export const visual_line_indent = (e: HTMLElement) => visualIndent(e, false)

/** Visual line < : outdent every selected line. */
export const visual_line_outdent = (e: HTMLElement) => visualIndent(e, true)

