/** Visual-line state, rendering and line motions. The edit family stays in
 * `visual.ts`; this module owns the line selection state and the native
 * line-rendering lane, which is why `indent`/`host_action` can use it without
 * pulling in the delete/put code. */
import {
    EditorLine,
    blockLines,
    caretEditor,
    editorLineAtCaret,
    editorLines,
    lineContentEnd,
    lineContentStart,
    lineIndexAt,
    lineIndexAtDomPoint,
    lineTextEnd,
    lineTextStart,
    lineWiseEnd,
    lineWiseStart,
} from "../dom/model"
import { sessionFor } from "../editor_session"
import { lineStarts } from "../text"
import { siteLineBlocks } from "../sites/policies"
import { lineSelectionBounds, lineSelectionSpan } from "./selection"

import { isDomEditor } from "../native_selection"
export interface LineSelection {
    anchor: number
    focus: number
    reversed?: boolean
    /** The leaf that held the caret when line mode started. Notion can
     * re-anchor an element-level selection on a wrapper afterwards. */
    root?: HTMLElement
    /** The line set captured at the start. Some editors re-render their
     * leaf DOM around the selection, so re-deriving lines mid-selection is
     * less reliable than keeping the starting structure. */
    lines?: EditorLine[]
    /** The lines came from a multi-root editor such as Notion. */
    multiRoot?: boolean
}

export const lineSelections = new WeakMap<HTMLElement, LineSelection>()

/** The active line selection for this document. Keeping a document-level
 * state covers editors such as Notion that move the recorded target from
 * an inner leaf to its wrapper after the selection is written. */
let activeLineSelection: { document: Document; state: LineSelection } | null = null

export function lineSelectionFor(e: HTMLElement): LineSelection | undefined {
    return lineSelections.get(e)
        || (activeLineSelection?.document === e.ownerDocument
            ? activeLineSelection.state
            : undefined)
}

/** Capture the internal visual-line state for a host action. The DOM
 * selection alone is not enough: `j`/`k` and the linewise commands read this
 * state. */
export function snapshotLineSelection(e: HTMLElement): LineSelection | null {
    const state = lineSelectionFor(e)
    return state ? { ...state } : null
}

/** Restore a snapshot and make it the document's active line selection.
 * Returns false when the editor has been replaced. */
export function restoreLineSelection(
    e: HTMLElement,
    snapshot: LineSelection,
): boolean {
    if (!e.isConnected) return false
    const state: LineSelection = { ...snapshot }
    lineSelections.set(e, state)
    activeLineSelection = { document: e.ownerDocument, state }
    return true
}

function renderLineSelection(e: HTMLElement): boolean {
    const state = lineSelectionFor(e)
    if (!state) return false
    const editor = state.root || caretEditor(e)
    const backward = state.focus < state.anchor ||
        (state.focus === state.anchor && state.reversed)
    if (isDomEditor(editor)) {
        // Recorded deferral (§5.1): linewise rendering is structural. Whole
        // blocks are selected between their parent's children
        // (`setBaseAndExtent(parent, start, parent, end + 1)`), hard breaks
        // need the after-the-break point, multi-root Notion leaves and the
        // Docs key-only mirror switch endpoint families. None of those are
        // whole-editor offsets, and the e2e matrix asserts the element-level
        // range shape. The line anchor/focus state above stays module-side.
        const lines = state.lines || editorLines(editor)
        const selection = editor.ownerDocument.getSelection()
        if (!selection || !lines.length) return false
        const boundary = (block: HTMLElement, after: boolean): [Node, number] => {
            const parent = block.parentNode
            const index = Array.prototype.indexOf.call(parent.childNodes, block)
            return [parent, index + (after ? 1 : 0)]
        }
        const bounds = lineSelectionBounds(state, lines.length)
        const first = lines[bounds.first]
        const last = lines[bounds.last]
        if (!first || !last) return false
        // Notion can refuse an element-level range around its only editable
        // leaf. A single selected whole line is safer as a text range.
        const textLine = state.multiRoot && first === last && first.wholeBlock
        // Key-only pages (Docs' accessibility mirror) read the selection as
        // character offsets. An element-level point around a block, or one
        // at a hard break, names the wrong characters there: the page jumps
        // to the start of the document and selects a single character.
        const keyOnly = sessionFor(editor).keyOnly
        const start = keyOnly
            ? lineTextStart(first)
            : textLine
                ? lineContentStart(first)
                : first.wholeBlock
                    ? boundary(first.block, false)
                    : lineWiseStart(first)
        const end = keyOnly
            ? lineTextEnd(last)
            : textLine
                ? lineContentEnd(last)
                : last.wholeBlock
                    ? boundary(last.block, true)
                    : lineWiseEnd(last)
        if (backward) selection.setBaseAndExtent(...end, ...start)
        else selection.setBaseAndExtent(...start, ...end)
        return true
    }
    const surface = sessionFor(editor).surface
    if (!surface) return false
    const span = lineSelectionSpan(surface.snapshot(), state)
    if (!span) return false
    return span.backward
        ? surface.setSelection(span.to, span.from)
        : surface.setSelection(span.from, span.to)
}

/** Lines for a visual line selection. Multi-root editors such as Notion
 * get every rendered editing block, not only the focused leaf. */
function visualLineStructure(
    e: HTMLElement,
    editor: HTMLElement,
): { lines: EditorLine[]; index: number; multiRoot?: boolean } | null {
    const blocks = siteLineBlocks(e)
    if (blocks?.length) {
        const lines = blocks.flatMap(blockLines)
        const caret = editorLineAtCaret(editor)
        if (caret) {
            const line = caret.lines[caret.index]
            const index = lineIndexAt(lines, line.block, line.start)
            if (index >= 0) return { lines, index, multiRoot: true }
        }
    }
    return editorLineAtCaret(editor)
}

/** Begin selecting whole logical lines: the focus's line, extended to the
 * selection anchor's line when a character selection is active (`V` from
 * visual mode). A collapsed caret still starts on its own line. */
export function visual_line_start(e: HTMLElement): boolean {
    if (!e) return false
    let anchor = 0
    let focus = 0
    let lines: EditorLine[] | undefined
    let multiRoot = false
    const editor = caretEditor(e)
    if (isDomEditor(editor)) {
        const lineCaret = visualLineStructure(e, editor)
        if (!lineCaret) return false
        focus = lineCaret.index
        anchor = focus
        lines = lineCaret.lines
        multiRoot = !!lineCaret.multiRoot
        const selection = editor.ownerDocument.getSelection()
        if (selection && !selection.isCollapsed && selection.anchorNode) {
            const index = lineIndexAtDomPoint(
                lines, selection.anchorNode, selection.anchorOffset)
            if (index >= 0) anchor = index
        }
    } else {
        const surface = sessionFor(editor).surface
        if (!surface) return false
        const snap = surface.snapshot()
        const starts = lineStarts(snap.text())
        const at = (offset: number) => starts.findIndex((start, i) =>
            start <= offset && (starts[i + 1] ?? Infinity) > offset)
        const anchorIndex = at(snap.selection.anchor)
        const focusIndex = at(snap.selection.head)
        if (focusIndex < 0) return false
        focus = focusIndex
        anchor = anchorIndex < 0 ? focus : anchorIndex
    }
    const state: LineSelection = { anchor, focus, root: editor, lines, multiRoot }
    lineSelections.set(e, state)
    activeLineSelection = { document: editor.ownerDocument, state }
    return renderLineSelection(e)
}

/** The line count a line move clamps to: the captured DOM lines when the
 * selection started in a rich editor, otherwise the surface's logical
 * lines. */
function lineCountFor(editor: HTMLElement, state: LineSelection): number {
    if (state.lines) return state.lines.length
    if (isDomEditor(editor)) return editorLines(editor).length
    const surface = sessionFor(editor).surface
    return surface ? surface.snapshot().lines().length : 0
}

function visualLineMove(e: HTMLElement, delta: number): boolean {
    if (!e || !lineSelectionFor(e)) return false
    const state = lineSelectionFor(e)
    const editor = state.root || caretEditor(e)
    const count = lineCountFor(editor, state)
    state.focus = Math.max(0, Math.min(count - 1, state.focus + delta))
    return renderLineSelection(e)
}

export const visual_line_next = (e: HTMLElement) => visualLineMove(e, 1)
export const visual_line_previous = (e: HTMLElement) => visualLineMove(e, -1)

/** Extend a visual-line selection to the first or last line, as gg/G do
 * in Vim: the anchor stays put and only the focus moves. */
export function visual_line_motion(e: HTMLElement, motion?: string): boolean {
    if (!e || !lineSelectionFor(e)) return false
    if (motion !== "document_start" && motion !== "document_end") return false
    const state = lineSelectionFor(e)
    const editor = state.root || caretEditor(e)
    const count = lineCountFor(editor, state)
    if (!count) return false
    state.focus = motion === "document_start" ? 0 : count - 1
    return renderLineSelection(e)
}

/** Swap the active linewise endpoint without changing the selected lines. */
export function visual_line_swap_ends(e: HTMLElement): boolean {
    const state = e && lineSelectionFor(e)
    if (!state) return false
    if (state.anchor === state.focus) state.reversed = !state.reversed
    else {
        const anchor = state.anchor
        state.anchor = state.focus
        state.focus = anchor
        state.reversed = false
    }
    return renderLineSelection(e)
}

/** Convert the selected whole lines back to a characterwise selection
 * covering their text: `v` from visual-line mode, as in Vim. The last
 * line's newline is not part of a characterwise selection. */
export function visual_line_to_char(e: HTMLElement): boolean {
    const state = e && lineSelectionFor(e)
    if (!state) return false
    const editor = state.root || caretEditor(e)
    const backward = state.focus < state.anchor ||
        (state.focus === state.anchor && state.reversed)
    if (isDomEditor(editor)) {
        // Recorded deferral (§5.1): the characterwise conversion keeps the
        // captured line structure and the key-only text-level endpoints; a
        // whole-document span would not reproduce hard-break or Docs shapes.
        const lines = state.lines || editorLines(editor)
        const bounds = lineSelectionBounds(state, lines.length)
        const first = lines[bounds.first]
        const last = lines[bounds.last]
        if (!first || !last) return false
        const keyOnly = sessionFor(editor).keyOnly
        const [startNode, startOffset] = keyOnly
            ? lineTextStart(first)
            : lineContentStart(first)
        const [endNode, endOffset] = keyOnly
            ? lineTextEnd(last)
            : lineContentEnd(last)
        if (!startNode || !endNode ||
            !startNode.isConnected || !endNode.isConnected) return false
        const selection = editor.ownerDocument.getSelection()
        if (!selection) return false
        if (backward)
            selection.setBaseAndExtent(endNode, endOffset, startNode, startOffset)
        else
            selection.setBaseAndExtent(startNode, startOffset, endNode, endOffset)
    } else {
        const surface = sessionFor(editor).surface
        if (!surface) return false
        const span = lineSelectionSpan(surface.snapshot(), state, false)
        if (!span) return false
        const converted = span.backward
            ? surface.setSelection(span.to, span.from)
            : surface.setSelection(span.from, span.to)
        if (!converted) return false
    }
    lineSelections.delete(e)
    lineSelections.delete(editor)
    if (activeLineSelection?.document === editor.ownerDocument)
        activeLineSelection = null
    return true
}

