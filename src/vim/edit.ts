/** Delete and change commands for the opt-in Vim editor layer.
 * Re-exported by `editor.ts`. */

import { applyToElem, isTextInput, isTextArea } from "../editor_utils"
import type { Register } from "../state"
import { ApplyResult, Snapshot } from "./surface/contract"
import { surfaceFor } from "./surface/resolver"
import { inputCaret } from "./caret"
import { lineBounds } from "./text"
import {
    blockBoundary,
    blockIsEmpty,
    caretLine,
    clearEmptyInlineMarks,
    deleteRichSelection,
    deletionOutcome,
    editorBlocks,
    firstEditorBlock,
    lastEditorBlock,
    lineContentEnd,
    lineContentStart,
    lineUnitFor,
    unitContentEnd,
} from "./dom"
import { siteDeleteLine, siteKeyOnly } from "./sites"

/** Turn a driver result into the lane's register shape: a synchronous
 * register when the cascade was synchronous, the settled promise chained to
 * the register when it was not. The old DOM lanes used `deletionOutcome` for
 * exactly this sync-or-promise wrapping. */
function applyRegister(
    result: ApplyResult,
    text: string,
    linewise: boolean,
): Register | false | Promise<Register | false> {
    if (!result.applied) return false
    const register = { text, linewise }
    return result.settled ? result.settled.then(() => register) : register
}

/** The range `dd` removes over a snapshot, plus the linewise register text
 * computed from the pre-edit text. The caret's line and its newline go
 * together; the last line absorbs the preceding newline so the buffer does
 * not keep a blank line behind. */
export interface LineRange {
    from: number
    to: number
    text: string
}

export function lineDeleteRange(snap: Snapshot): LineRange {
    const text = snap.text()
    const caret = snap.selection.head
    const lineStart = text.lastIndexOf("\n", caret - 1) + 1
    const newline = text.indexOf("\n", caret)
    const lineEnd = newline < 0 ? text.length : newline
    let start = lineStart
    if (newline < 0 && start > 0) start -= 1
    return {
        from: start,
        to: newline < 0 ? text.length : newline + 1,
        text: text.slice(lineStart, lineEnd) + "\n",
    }
}

/** The range `cc` empties over a snapshot, keeping the line's newline so the
 * replacement text stays on its own line. `from === to` means the line was
 * already empty; the lane only places the caret then. */
export function lineChangeRange(snap: Snapshot): LineRange {
    const text = snap.text()
    const caret = snap.selection.head
    const lineStart = text.lastIndexOf("\n", caret - 1) + 1
    const newline = text.indexOf("\n", caret)
    const lineEnd = newline < 0 ? text.length : newline
    return {
        from: lineStart,
        to: lineEnd,
        text: text.slice(lineStart, lineEnd) + "\n",
    }
}

export function delete_under_caret(
    e: HTMLElement,
    count = 1,
): Register | false | Promise<Register | false> {
    if (!e) return false
    const repeat = Math.max(1, Math.min(count || 1, 1000))
    if (e.isContentEditable) {
        // The rich cascade behind the contract: the line's block-local text
        // gives the register and the range, mapped to whole-editor offsets.
        // The block model already declines a caret at the line end (including
        // an editor placeholder line), so no selection-shape guard is needed.
        const surface = surfaceFor(e)
        if (!surface) return false
        const block = surface.snapshot().caretBlock
        const [, lineEnd] = lineBounds(block.text, block.caret)
        if (block.caret >= lineEnd) return false
        const end = Math.min(block.caret + repeat, lineEnd)
        const text = block.text.slice(block.caret, end)
        const from = block.from + block.caret
        const result = surface.apply({
            from,
            to: block.from + end,
            text: "",
            select: { anchor: from },
            label: "x",
        })
        return applyRegister(result, text, false)
    }
    const surface = surfaceFor(e)
    if (siteKeyOnly(e) && !surface) {
        return applyToElem(e, input => {
            if (!isTextInput(input)) return false
            if (input.selectionStart === null || input.selectionEnd === null) return false
            const caret = inputCaret(input)
            const [, lineEnd] = lineBounds(input.value, caret)
            if (caret >= lineEnd) return false
            const end = Math.min(caret + repeat, lineEnd)
            const text = input.value.slice(caret, end)
            input.setSelectionRange(caret, end)
            const deleted = input.ownerDocument.execCommand("insertText", false, "")
            return deleted ? { text, linewise: false } : false
        })
    }
    if (!surface) return false
    const snap = surface.snapshot()
    const caret = snap.selection.head
    const [, lineEnd] = lineBounds(snap.text(), caret)
    if (caret >= lineEnd) return false
    const end = Math.min(caret + repeat, lineEnd)
    const text = snap.text().slice(caret, end)
    const result = surface.apply({
        from: caret,
        to: end,
        text: "",
        select: { anchor: caret },
        label: "x",
    })
    return result.applied ? { text, linewise: false } : false
}

export function delete_to_line_end(e: HTMLElement): Register | false | Promise<Register | false> {
    if (!e) return false
    if (e.isContentEditable) {
        const surface = surfaceFor(e)
        if (!surface) return false
        const block = surface.snapshot().caretBlock
        const [, lineEnd] = lineBounds(block.text, block.caret)
        if (block.caret >= lineEnd) return false
        const text = block.text.slice(block.caret, lineEnd)
        const from = block.from + block.caret
        const result = surface.apply({
            from,
            to: block.from + lineEnd,
            text: "",
            select: { anchor: from },
            label: "D",
        })
        return applyRegister(result, text, false)
    }
    const surface = surfaceFor(e)
    if (siteKeyOnly(e) && !surface) {
        return applyToElem(e, input => {
            if (!isTextInput(input)) return false
            if (input.selectionStart === null || input.selectionEnd === null) return false
            const caret = inputCaret(input)
            const [, lineEnd] = lineBounds(input.value, caret)
            if (caret >= lineEnd) return false
            const text = input.value.slice(caret, lineEnd)
            input.setSelectionRange(caret, lineEnd)
            const deleted = input.ownerDocument.execCommand("insertText", false, "")
            return deleted ? { text, linewise: false } : false
        })
    }
    if (!surface) return false
    const snap = surface.snapshot()
    const caret = snap.selection.head
    const [, lineEnd] = lineBounds(snap.text(), caret)
    if (caret >= lineEnd) return false
    const text = snap.text().slice(caret, lineEnd)
    const result = surface.apply({
        from: caret,
        to: lineEnd,
        text: "",
        select: { anchor: caret },
        label: "D",
    })
    return result.applied ? { text, linewise: false } : false
}

export function delete_line(e: HTMLElement): Register | false | Promise<Register | false> {
    if (!e) return false
    if (e.isContentEditable) {
        const surface = surfaceFor(e)
        if (!surface) return false
        const caretBlock = surface.snapshot().caretBlock
        const caret = caretBlock.caret
        const lineStart = caretBlock.text.lastIndexOf("\n", caret - 1) + 1
        const newline = caretBlock.text.indexOf("\n", caret)
        const lineEnd = newline < 0 ? caretBlock.text.length : newline
        const firstInBlock = lineStart === 0
        const lastInBlock = lineEnd === caretBlock.text.length
        // A line inside a block is deleted on its own, including the hard
        // break that belongs to it. Only a whole block keeps the page's
        // block-level delete channel and the structural range below.
        if (!(firstInBlock && lastInBlock)) {
            const text = caretBlock.text.slice(lineStart, lineEnd) + "\n"
            const from = caretBlock.from +
                (lastInBlock ? lineStart - 1 : lineStart)
            const to = lastInBlock
                ? caretBlock.from + lineEnd
                : caretBlock.from + lineEnd + 1
            const result = surface.apply({
                from,
                to,
                text: "",
                select: { anchor: from },
                kind: "linewise",
                label: "dd",
            })
            return applyRegister(result, text, true)
        }
        const selection = e.ownerDocument.getSelection()
        if (!selection?.focusNode || !e.contains(selection.focusNode)) return false
        const line = caretLine(e)
        if (!line) return false
        const text = line.text + "\n"
        // Block editors delete the whole unit with their own Backspace after
        // it has been cleared; a plain DOM deletion would leave an empty block.
        const siteDeletion = siteDeleteLine(e)
        if (siteDeletion !== null) return deletionOutcome(text, true, siteDeletion)
        const block = line.block
        const unit = lineUnitFor(block)
        const previous = unit.previousElementSibling as HTMLElement | null
        const next = unit.nextElementSibling as HTMLElement | null
        const range = e.ownerDocument.createRange()
        if (previous) {
            // Text-level start: element-level endpoints make Firefox strip
            // neighboring whitespace. Element-level end only when the unit
            // ends with hard breaks or editor placeholders, so they are
            // removed with the unit instead of leaking into the previous one.
            const [startNode, startOffset] = blockBoundary(lastEditorBlock(previous), true)
            const [endNode, endOffset] = unitContentEnd(unit)
            range.setStart(startNode, startOffset)
            range.setEnd(endNode, endOffset)
        } else if (next) {
            const [startNode, startOffset] = blockBoundary(block, false)
            const [endNode, endOffset] = blockBoundary(firstEditorBlock(next), false)
            range.setStart(startNode, startOffset)
            range.setEnd(endNode, endOffset)
        } else {
            range.selectNodeContents(unit)
        }
        selection.removeAllRanges()
        selection.addRange(range)
        return deletionOutcome(text, true, deleteRichSelection(e, () => {
            if (!e.ownerDocument.execCommand("delete")) return false
            // A page that takes the Backspace places its own caret; place
            // one only after the native fallback.
            const remaining = editorBlocks(e)
            const following = next && next.isConnected
                ? remaining.find(candidate => candidate === next || next.contains(candidate)) || next
                : null
            const preceding = previous && previous.isConnected
                ? remaining.find(candidate => candidate === previous || previous.contains(candidate)) || previous
                : null
            if (following) {
                const [node, offset] = blockBoundary(following, false)
                selection.setBaseAndExtent(node, offset, node, offset)
            } else if (preceding) {
                const [node, offset] = blockBoundary(preceding, false)
                selection.setBaseAndExtent(node, offset, node, offset)
            } else {
                selection.setBaseAndExtent(e, 0, e, 0)
            }
            return true
        }))
    }
    const surface = surfaceFor(e)
    if (siteKeyOnly(e) && !surface) {
        return applyToElem(e, input => {
            if (!isTextArea(input) || input.selectionStart === null) return false
            const caret = inputCaret(input)
            const lineStart = input.value.lastIndexOf("\n", caret - 1) + 1
            let start = lineStart
            const newline = input.value.indexOf("\n", caret)
            const end = newline < 0 ? input.value.length : newline + 1
            if (newline < 0 && start > 0) start -= 1
            const text = input.value.slice(
                lineStart, newline < 0 ? input.value.length : newline,
            ) + "\n"
            // A key-only mirror owns the whole document behind the textarea,
            // so the windowed value cannot select a line boundary. Give the
            // site its own line-delete key before the textarea edit.
            const siteDeletion = siteDeleteLine(input)
            if (siteDeletion !== null) return deletionOutcome(text, true, siteDeletion)
            input.setSelectionRange(start, end)
            const deleted = input.ownerDocument.execCommand("insertText", false, "")
            return deleted ? { text, linewise: true } : false
        })
    }
    if (!surface) return false
    // An input has no logical lines; deleting one is a text edit, not dd.
    if (!isTextArea(e)) return false
    const range = lineDeleteRange(surface.snapshot())
    const result = surface.apply({
        from: range.from,
        to: range.to,
        text: "",
        select: { anchor: range.from },
        kind: "linewise",
        label: "dd",
    })
    return result.applied ? { text: range.text, linewise: true } : false
}

/** cc: empty the caret's line for replacement, keeping its block in place
 * so the replacement text stays in it. */
export function change_line(e: HTMLElement): Register | false {
    if (!e) return false
    if (!e.isContentEditable) {
        const surface = surfaceFor(e)
        if (siteKeyOnly(e) && !surface) {
            return applyToElem(e, input => {
                if (!isTextInput(input)) return false
                if (input.selectionStart === null) return false
                const caret = inputCaret(input)
                const start = input.value.lastIndexOf("\n", caret - 1) + 1
                const newline = input.value.indexOf("\n", caret)
                const end = newline < 0 ? input.value.length : newline
                const text = input.value.slice(start, end) + "\n"
                if (start === end) {
                    input.setSelectionRange(start, start)
                    return { text, linewise: true }
                }
                input.setSelectionRange(start, end)
                const changed = input.ownerDocument.execCommand("insertText", false, "")
                return changed ? { text, linewise: true } : false
            })
        }
        if (!surface) return false
        const range = lineChangeRange(surface.snapshot())
        if (range.from === range.to) {
            surface.setSelection(range.from, range.from)
            return { text: range.text, linewise: true }
        }
        const result = surface.apply({
            from: range.from,
            to: range.to,
            text: "",
            select: { anchor: range.from },
            kind: "linewise",
            label: "cc",
        })
        return result.applied ? { text: range.text, linewise: true } : false
    }
    const selection = e.ownerDocument.getSelection()
    const line = caretLine(e)
    if (!line || !selection?.focusNode || !e.contains(selection.focusNode)) return false
    const text = line.text + "\n"
    if (line.wholeBlock && blockIsEmpty(line.block)) {
        // Nothing to empty: place the caret and let insert mode take over.
        const [node, offset] = blockBoundary(line.block, false)
        selection.setBaseAndExtent(node, offset, node, offset)
        return { text, linewise: true }
    }
    if (line.wholeBlock && line.block.querySelector('[contenteditable="false"]')) {
        // Token editors (a pill bar) put non-editable chrome inside the one
        // editable block; selecting the block's children is how their own
        // delete channel removes a whole token.
        selection.selectAllChildren(line.block)
    } else {
        // Generic content clear. Land it through the surface when the
        // surface's caret block is this line's block: the global offsets
        // reproduce the lane's text-level selection exactly (the line's
        // content only, keeping the block and the hard break that ends it).
        // `kind: "block"` keeps the direct native clear synchronous, because
        // insert mode starts on cc's result.
        const surface = surfaceFor(e)
        const snap = surface?.snapshot()
        if (surface && snap && snap.caretBlock.id === line.block) {
            const from = snap.caretBlock.from + line.start
            const to = snap.caretBlock.from + line.end
            const result = surface.apply({
                from,
                to,
                text: "",
                select: { anchor: from },
                kind: "block",
                label: "cc",
            })
            if (!result.applied) return false
            clearEmptyInlineMarks(line.block, selection)
            return { text, linewise: true }
        }
        // Selection-shape fallback (no surface, or a caret block the surface
        // did not resolve). Selecting the block's text, not the block
        // element, keeps model-owned editors from adding an empty paragraph;
        // a soft line keeps the hard break that ends it so the replacement
        // text stays on its own line.
        const [startNode, startOffset] = lineContentStart(line)
        const [endNode, endOffset] = lineContentEnd(line)
        if (!startNode || !endNode ||
            !e.contains(startNode) || !e.contains(endNode)) return false
        selection.setBaseAndExtent(startNode, startOffset, endNode, endOffset)
    }
    const changed = e.ownerDocument.execCommand("insertText", false, "")
    if (changed) clearEmptyInlineMarks(line.block, selection)
    return changed ? { text, linewise: true } : false
}
