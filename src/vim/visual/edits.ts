/** The visual edit family: delete/yank/change/deselect and put, including
 * the linewise variants and the change-caret guard. These operate on the
 * live DOM selection where the native channel requires it, and on the
 * surface for snapshot-shaped selections. */
import type { Register } from "../../state"
import { sessionFor } from "../editor_session"
import {
    blockBoundary,
    blockCaret,
    blockCaretAt,
    buildBlockText,
    caretEditor,
    clearEmptyInlineMarks,
    editorBlocks,
    editorLines,
    lastEditorBlock,
    lineContentEnd,
    lineContentStart,
    lineTextEnd,
    lineTextStart,
    lineUnitFor,
    setBlockCaret,
    unitContentEnd,
    BlockPoint,
} from "../dom/model"
import {
    deleteRichSelection,
    deletionOutcome,
} from "../dom/keys"
import {
    putOverUnits,
    selectUnitContent,
} from "../put"
import { lineSelectionBounds, lineSelectionFocusStart, lineSelectionSpan, visualPutRange } from "./selection"
import { lineStarts } from "../text"
import { LineSelection, lineSelectionFor } from "./line"

export function selectedText(e: HTMLElement): string | null {
    if (!e) return null
    if (e.isContentEditable) {
        const selection = e.ownerDocument.getSelection()
        if (!selection?.anchorNode || !selection.focusNode || selection.isCollapsed ||
            !e.contains(selection.anchorNode) || !e.contains(selection.focusNode)) return null
        return selection.toString() || null
    }
    const surface = sessionFor(e).surface
    if (!surface) return null
    const snap = surface.snapshot()
    const start = Math.min(snap.selection.anchor, snap.selection.head)
    const end = Math.max(snap.selection.anchor, snap.selection.head)
    if (start === end) return null
    return snap.text().slice(start, end) || null
}

/** The pill containing the whole selection, if the selection stays inside
 * one inline token. Pills are inline tokens with non-editable hover chrome;
 * whole-token selections, and pills whose value is quoted or multi-word, are
 * ignored by the page's own delete, so those use the native channel. */
function selectedAtom(e: HTMLElement, range: Range): HTMLElement | null {
    let node: Node | null = range.commonAncestorContainer
    while (node && node !== e) {
        if (node.nodeType === Node.ELEMENT_NODE) {
            const atom = node as HTMLElement
            if (atom.getAttribute("role") === "listitem" &&
                atom.querySelector('[contenteditable="false"]') &&
                atom.contains(range.startContainer) &&
                atom.contains(range.endContainer)) {
                const value = buildBlockText(atom).text
                if (/[\s"]/.test(value)) return atom
                const segments = buildBlockText(atom).segments
                    .filter(segment => !segment.isBreak && segment.length > 0)
                const first = segments[0]
                const last = segments[segments.length - 1]
                if (!first || !last) return null
                const visible = e.ownerDocument.createRange()
                visible.setStart(first.node, 0)
                visible.setEnd(last.node, last.length)
                if (range.compareBoundaryPoints(
                        Range.START_TO_START, visible) <= 0 &&
                    range.compareBoundaryPoints(
                        Range.END_TO_END, visible) >= 0)
                    return atom
            }
        }
        node = node.parentNode
    }
    return null
}

/** Delete the current editor visual selection without rewriting surrounding
 * markup, reporting the removed text for the unnamed register. */
export function visual_delete(e: HTMLElement): Register | false | Promise<Register | false> {
    if (!e) return false
    const text = selectedText(e)
    if (text === null) return false
    if (e.isContentEditable) {
        const selection = e.ownerDocument.getSelection()
        const range = selection?.rangeCount ? selection.getRangeAt(0) : null
        const atom = range ? selectedAtom(e, range) : null
        if (atom) {
            // Token editors can consume a delete key for a selection that
            // covers a whole token without editing. Delete it with the
            // native command instead, synchronously, so a following `c`
            // enters insert mode only after the token is gone.
            const html = e.innerHTML
            e.ownerDocument.execCommand("insertText", false, "")
            if (e.innerHTML === html)
                e.ownerDocument.execCommand("delete")
            if (atom.isConnected && !buildBlockText(atom).text) {
                const whole = e.ownerDocument.createRange()
                whole.selectNode(atom)
                selection?.removeAllRanges()
                selection?.addRange(whole)
                if (!e.ownerDocument.execCommand("delete"))
                    atom.remove()
            }
            const deleted = e.innerHTML !== html || !atom.isConnected ||
                !buildBlockText(atom).text
            return deleted ? { text, linewise: false } : false
        }
        return deletionOutcome(text, false, deleteRichSelection(e,
            () => e.ownerDocument.execCommand("insertText", false, "")))
    }
    const surface = sessionFor(e).surface
    if (!surface) return false
    const snap = surface.snapshot()
    const start = Math.min(snap.selection.anchor, snap.selection.head)
    const end = Math.max(snap.selection.anchor, snap.selection.head)
    if (start === end) return false
    const result = surface.apply({
        from: start,
        to: end,
        text: "",
        select: { anchor: start },
        label: "d",
    })
    return result.applied ? { text, linewise: false } : false
}

/** Read the selected editor text for a clipboard yank, then collapse
 * to the yanked text's start: leaving visual mode deselects, as in Vim. */
export function visual_yank(e: HTMLElement): string | null {
    const text = selectedText(e)
    if (text === null) return null
    if (e.isContentEditable) {
        const selection = e.ownerDocument.getSelection()
        const range = selection.getRangeAt(0)
        selection.setBaseAndExtent(
            range.startContainer, range.startOffset, range.startContainer, range.startOffset)
        return text
    }
    const surface = sessionFor(e).surface
    if (!surface) return null
    const snap = surface.snapshot()
    const start = Math.min(snap.selection.anchor, snap.selection.head)
    surface.setSelection(start, start)
    return text
}

/** Collapse a character selection to its own caret end, for leaving
 * visual mode without a selection. */
export function visual_deselect(e: HTMLElement): boolean {
    if (!e) return false
    if (e.isContentEditable) {
        const surface = sessionFor(e).surface
        if (surface) {
            // The caret's block is the snapshot's eager O(block) read, and
            // `setCaretInBlock` writes it back without a whole-editor pass -
            // the same channel find's DOM move uses. `caretBlock.caret` is
            // exactly the focus point, the end the lane has always collapsed
            // to.
            const block = surface.snapshot().caretBlock
            if (surface.setCaretInBlock?.(block.id, block.caret)) return true
        }
        // A contenteditable whose block model cannot read the caret keeps the
        // pre-surface collapse at the focus point.
        const selection = e.ownerDocument.getSelection()
        if (!selection?.focusNode || !e.contains(selection.focusNode)) return false
        selection.collapse(selection.focusNode, selection.focusOffset)
        return true
    }
    const surface = sessionFor(e).surface
    if (!surface) return false
    const head = surface.snapshot().selection.head
    return surface.setSelection(head, head)
}

/** Collapse a line selection into its focus line's start, for leaving
 * visual line mode: the block-range selection has no text-level caret of
 * its own. */
export function visual_line_deselect(e: HTMLElement): boolean {
    if (!e) return false
    const state = lineSelectionFor(e)
    const editor = state?.root || caretEditor(e)
    if (!state) return visual_deselect(editor)
    if (editor.isContentEditable) {
        // Recorded deferral (§5.1): the focus line's start needs the
        // module-side line structure. A line after a hard break starts
        // *after* the break, which `blockPointToDom`/`setCaretInBlock` cannot
        // name (they map the break offset to the point before it), and the
        // Docs key-only mirror requires text-level endpoints. The state
        // itself stays module-side; only the landing is structural.
        const lines = state.lines || editorLines(editor)
        const line = lines[lineSelectionBounds(state, lines.length).focus]
        if (!line) return false
        const [node, offset] = sessionFor(editor).keyOnly
            ? lineTextStart(line)
            : lineContentStart(line)
        const selection = editor.ownerDocument.getSelection()
        if (!selection || !node || !node.isConnected) return false
        selection.setBaseAndExtent(node, offset, node, offset)
        return true
    }
    const surface = sessionFor(editor).surface
    if (!surface) return false
    const start = lineSelectionFocusStart(surface.snapshot(), state)
    if (start === null) return false
    return surface.setSelection(start, start)
}

/** Delete a characterwise selection before returning to insert mode,
 * with the caret where the changed text began, as in Vim. */
export function visual_change(e: HTMLElement): Register | false | Promise<Register | false> {
    if (!e) return false
    const point = e.isContentEditable ? rangeStartPoint(e) : null
    const deletion = visual_delete(e)
    if (point) keepChangeCaret(e, point, deletion)
    return deletion
}

/** The start of the selected range as a block-local point that survives
 * the deletion about to happen: everything before it is untouched, so
 * the same offset still names the change's start afterwards. */
export function rangeStartPoint(e: HTMLElement): BlockPoint | null {
    const selection = e.ownerDocument.getSelection()
    if (!selection?.rangeCount) return null
    const range = selection.getRangeAt(0)
    const caret = blockCaretAt(e, range.startContainer, range.startOffset)
    return caret ? { block: caret.block, offset: caret.textOffset } : null
}

/** Vim puts the caret where the changed text began, whatever the page's
 * own delete handler did with it: Slack's editor removes the emptied
 * code span, merges its neighbors and lands the caret after them - the
 * end of the line for one span, just before the next span for two.
 * After the edit completes, put the caret back only when the page left
 * it elsewhere, so editors that place it correctly, such as
 * ProseMirror, never see an extra selection write. */
export function keepChangeCaret(
    e: HTMLElement,
    point: BlockPoint,
    deletion: unknown,
    preferred?: { node: Node; offset: number },
) {
    const restore = () => {
        // One more page turn: the page may re-render after deleting.
        setTimeout(() => {
            if (!e.isConnected || !e.contains(point.block)) return
            // Prefer the exact text node the change started in: offset N can
            // be ambiguous at an inline boundary, and restoring the block
            // offset alone may land on the other side of a code/link span.
            if (
                preferred &&
                preferred.node.isConnected &&
                preferred.node.nodeType === Node.TEXT_NODE &&
                point.block.contains(preferred.node)
            ) {
                const node = preferred.node as Text
                const offset = Math.max(0, Math.min(preferred.offset, node.length))
                e.ownerDocument.getSelection()?.setBaseAndExtent(
                    node, offset, node, offset,
                )
                return
            }
            const caret = blockCaret(e)
            if (caret?.block === point.block && caret.textOffset === point.offset) return
            setBlockCaret(e, point)
        }, 0)
    }
    if (deletion && typeof (deletion as Promise<unknown>).then === "function")
        void (deletion as Promise<unknown>).then(restore, restore)
    else restore()
}

/** The text of a visual-line selection, each line with its newline. */
function selectedLineText(
    state: LineSelection,
    editor: HTMLElement,
): string | null {
    if (editor.isContentEditable) {
        const lines = state.lines || editorLines(editor)
        const bounds = lineSelectionBounds(state, lines.length)
        const first = lines[bounds.first]
        if (!first) return null
        return lines.slice(bounds.first, bounds.last + 1)
            .map(line => line.text + "\n")
            .join("")
    }
    const surface = sessionFor(editor).surface
    if (!surface) return null
    const snap = surface.snapshot()
    const start = Math.min(snap.selection.anchor, snap.selection.head)
    const end = Math.max(snap.selection.anchor, snap.selection.head)
    if (start === end) return null
    return snap.text().slice(start, end).replace(/\n?$/, "\n")
}

/** Keep the selected rich-text line in place so replacement text stays in it. */
export function visual_line_change(e: HTMLElement): Register | false | Promise<Register | false> {
    if (!e) return false
    const state = lineSelectionFor(e)
    const editor = state?.root || caretEditor(e)
    const text = state ? selectedLineText(state, editor) : null
    if (text === null) return false
    if (!editor.isContentEditable)
        return deletionOutcome(text, true, visual_delete(editor))
    if (!state || state.anchor !== state.focus) return false
    const lines = state.lines || editorLines(editor)
    const line = lines[state.anchor]
    const selection = editor.ownerDocument.getSelection()
    if (!line || !selection?.anchorNode) return false
    // Key-only pages (Docs) read character offsets; selecting the element
    // itself would make them jump and select the wrong characters. Rich
    // editors select the line's text too: an element-level range is refused
    // by ProseMirror/Slate and can become an extra empty paragraph.
    const keyOnly = sessionFor(editor).keyOnly
    const [startNode, startOffset] = keyOnly
        ? lineTextStart(line)
        : lineContentStart(line)
    const [endNode, endOffset] = keyOnly
        ? lineTextEnd(line)
        : lineContentEnd(line)
    if (!startNode || !endNode ||
        !startNode.isConnected || !endNode.isConnected) return false
    selection.setBaseAndExtent(startNode, startOffset, endNode, endOffset)
    if (keyOnly) {
        const changed = editor.ownerDocument.execCommand("insertText", false, "")
        return changed ? { text, linewise: true } : false
    }
    // Use the page-first delete channel so model-owned editors (Slate) take
    // the edit; a plain contenteditable falls through to the native command.
    const changed = deleteRichSelection(editor,
        () => editor.ownerDocument.execCommand("insertText", false, ""))
        .then(result => {
            if (result) clearEmptyInlineMarks(line.block, selection)
            return result
        })
    return deletionOutcome(text, true, changed)
}

/** Delete complete selected editor lines and report them as a linewise
 * register, then leave visual-line mode through the caller's exit. */
export function visual_line_delete(e: HTMLElement): Register | false | Promise<Register | false> {
    const state = e && lineSelectionFor(e)
    if (!state) return false
    const editor = state.root || caretEditor(e)
    const text = selectedLineText(state, editor)
    if (text === null) return false
    const lines = state.lines || (editor.isContentEditable ? editorLines(editor) : [])
    const bounds = lines.length
        ? lineSelectionBounds(state, lines.length)
        : null
    const selectedBlocks = bounds
        ? lines.slice(bounds.first, bounds.last + 1).map(line => line.block)
        : []
    const result = visual_delete(editor)
    if (!editor.isContentEditable || !selectedBlocks.length)
        return deletionOutcome(text, true, result)
    return deletionOutcome(text, true, (async () => {
        const settled = await result
        // A model-owned editor can leave an emptied block behind after a
        // linewise delete. Vim removes the line, not just its text; drop
        // selected blocks that survived as empty and keep at least one.
        if (selectedBlocks.length) {
            const blocks = editorBlocks(editor)
            for (const block of selectedBlocks) {
                if (blocks.length <= 1) break
                if (!block.isConnected || !blocks.includes(block)) continue
                if (buildBlockText(block).text) continue
                block.remove()
                blocks.splice(blocks.indexOf(block), 1)
            }
        }
        return settled
    })())
}

/** Copy complete selected editor lines, with a trailing newline for
 * linewise paste, then collapse to the first selected line's start:
 * leaving visual line mode deselects, as in Vim. */
export function visual_line_yank(e: HTMLElement): string | null {
    const state = e && lineSelectionFor(e)
    if (!state) return null
    const editor = state.root || caretEditor(e)
    const text = selectedLineText(state, editor)
    if (text === null) return null
    if (editor.isContentEditable) {
        const selection = editor.ownerDocument.getSelection()
        if (!selection?.anchorNode || !selection.focusNode) return null
        const lines = state.lines || editorLines(editor)
        const bounds = lineSelectionBounds(state, lines.length)
        const first = lines[bounds.first]
        if (!first) return null
        const [node, offset] = sessionFor(editor).keyOnly
            ? lineTextStart(first)
            : lineContentStart(first)
        if (node && node.isConnected)
            selection.setBaseAndExtent(node, offset, node, offset)
        return text
    }
    const surface = sessionFor(editor).surface
    if (!surface) return null
    const span = lineSelectionSpan(surface.snapshot(), state)
    if (!span) return null
    surface.setSelection(span.from, span.from)
    return text
}

/** Visual p over a characterwise selection: a charwise register
 * replaces the selected characters; a linewise register replaces the
 * line units the selection touches. */
export function visual_put(
    e: HTMLElement,
    text?: string,
    linewise?: boolean,
): boolean | Promise<boolean> {
    if (!e || text === undefined) return false
    if (e.isContentEditable) {
        const selection = e.ownerDocument.getSelection()
        if (!selection?.anchorNode || !selection.focusNode || selection.isCollapsed ||
            !e.contains(selection.anchorNode) || !e.contains(selection.focusNode)) return false
        if (!linewise)
            return e.ownerDocument.execCommand("insertText", false, text)
        const blocks = editorBlocks(e)
        const containing = (node: Node) =>
            blocks.findIndex(block => block === node || block.contains(node))
        const first = containing(selection.anchorNode)
        const last = containing(selection.focusNode)
        if (first < 0 || last < 0) return false
        return putOverUnits(e, text,
            lineUnitFor(blocks[Math.min(first, last)]),
            lineUnitFor(blocks[Math.max(first, last)]))
    }
    const surface = sessionFor(e).surface
    if (!surface) return false
    const range = visualPutRange(surface.snapshot(), text, !!linewise)
    if (!range) return false
    const result = surface.apply({
        from: range.from,
        to: range.to,
        text: range.text,
        select: { anchor: range.from + range.text.length },
        label: "p",
    })
    return result.applied
}

/** Visual p over selected whole lines: a linewise register replaces the
 * selected units with its lines; a charwise register makes the first
 * unit its text and removes the remaining ones. */
export function visual_line_put(
    e: HTMLElement,
    text?: string,
    linewise?: boolean,
): boolean | Promise<boolean> {
    if (!e || text === undefined) return false
    const state = lineSelectionFor(e)
    if (!state) return false
    const editor = state.root || caretEditor(e)
    if (editor.isContentEditable) {
        const lines = state.lines || editorLines(editor)
        if (Math.min(state.anchor, state.focus) >= lines.length) return false
        const bounds = lineSelectionBounds(state, lines.length)
        const selected = lines.slice(bounds.first, bounds.last + 1)
        // Linewise put over a partial line still needs a line-level write
        // channel. The unit path stays exact for complete blocks.
        if (!selected.length || selected.some(line => !line.wholeBlock)) return false
        const firstUnit = lineUnitFor(selected[0].block)
        const lastUnit = lineUnitFor(selected[selected.length - 1].block)
        if (linewise) return putOverUnits(editor, text, firstUnit, lastUnit)
        if (firstUnit === lastUnit) {
            selectUnitContent(editor, firstUnit)
            return editor.ownerDocument.execCommand("insertText", false, text)
        }
        return (async () => {
            // The units after the first go first, then the first unit's
            // content becomes the register text.
            const range = editor.ownerDocument.createRange()
            const [startNode, startOffset] =
                blockBoundary(lastEditorBlock(firstUnit), true)
            const [endNode, endOffset] = unitContentEnd(lastUnit)
            range.setStart(startNode, startOffset)
            range.setEnd(endNode, endOffset)
            const selection = editor.ownerDocument.getSelection()
            selection.removeAllRanges()
            selection.addRange(range)
            if (!await deleteRichSelection(editor,
                () => editor.ownerDocument.execCommand("delete"))) return false
            // A page that re-rendered the first unit away with the rest
            // still gets the register text at the caret the deletion
            // left behind.
            if (firstUnit.isConnected) selectUnitContent(editor, firstUnit)
            return editor.ownerDocument.execCommand("insertText", false, text)
        })()
    }
    const surface = sessionFor(editor).surface
    if (!surface) return false
    const snap = surface.snapshot()
    const lineCount = lineStarts(snap.text()).length
    if (Math.min(state.anchor, state.focus) >= lineCount) return false
    const span = lineSelectionSpan(snap, state)
    if (!span) return false
    const insertion = linewise
        ? text.replace(/\n$/, "") + "\n"
        : text + "\n"
    const result = surface.apply({
        from: span.from,
        to: span.to,
        text: insertion,
        select: { anchor: span.from + insertion.length },
        kind: "linewise",
        label: "p",
    })
    return result.applied
}

