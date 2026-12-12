/** Delete and change commands for the opt-in Vim editor layer.
 * Re-exported by `editor.ts`. */

import { applyToElem, isTextInput, isTextArea } from "../editor_utils"
import type { Register } from "../state"
import { Snapshot } from "./surface/contract"
import { surfaceFor } from "./surface/resolver"
import { inputCaret } from "./caret"
import { lineBounds } from "./text"
import {
    blockBoundary,
    blockCaret,
    blockIsEmpty,
    blockPointToDom,
    caretLine,
    clearEmptyInlineMarks,
    deleteRichSelection,
    deletionOutcome,
    editorBlocks,
    firstEditorBlock,
    isPlaceholderText,
    lastEditorBlock,
    lineContentEnd,
    lineContentStart,
    lineUnitFor,
    lineWiseEnd,
    lineWiseStart,
    unitContentEnd,
} from "./dom"
import { siteDeleteLine, siteKeyOnly } from "./sites"
import { keepChangeCaret } from "./visual"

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
        const selection = e.ownerDocument.getSelection()
        if (!selection?.focusNode || !e.contains(selection.focusNode)) return false
        const model = blockCaret(e)
        if (!model) return false
        const [, lineEnd] = lineBounds(model.text, model.textOffset)
        if (model.textOffset >= lineEnd) return false
        const end = Math.min(model.textOffset + repeat, lineEnd)
        const [endNode, endOffset] = blockPointToDom(model.block, end)
        if (!endNode || !e.contains(endNode)) return false
        selection.setBaseAndExtent(
            model.focusNode, model.focusOffset, endNode, endOffset)
        if (selection.isCollapsed) return false
        if (repeat === 1 && isPlaceholderText(selection.focusNode as Text) &&
            selection.toString() === selection.focusNode.textContent) {
            selection.collapse(selection.anchorNode, selection.anchorOffset)
            return false
        }
        const point = { block: model.block, offset: model.textOffset }
        const preferred = selection.anchorNode
            ? { node: selection.anchorNode, offset: selection.anchorOffset }
            : undefined
        const text = model.text.slice(model.textOffset, end)
        // Page-first like every other rich deletion: Slate only follows
        // beforeinput, ProseMirror usually handles the Backspace, and the
        // native execCommand remains the final fallback.
        const deletion = deleteRichSelection(e,
            () => e.ownerDocument.execCommand("insertText", false, ""))
        keepChangeCaret(e, point, deletion, preferred)
        return deletionOutcome(text, false, deletion)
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
        const selection = e.ownerDocument.getSelection()
        if (!selection?.focusNode || !e.contains(selection.focusNode)) return false
        const model = blockCaret(e)
        if (!model) return false
        const [, lineEnd] = lineBounds(model.text, model.textOffset)
        if (model.textOffset >= lineEnd) return false
        const [node, offset] = blockPointToDom(model.block, lineEnd)
        if (!node || !e.contains(node)) return false
        selection.setBaseAndExtent(model.focusNode, model.focusOffset, node, offset)
        const point = { block: model.block, offset: model.textOffset }
        const text = model.text.slice(model.textOffset, lineEnd)
        const deletion = deleteRichSelection(e,
            () => e.ownerDocument.execCommand("insertText", false, ""))
        keepChangeCaret(e, point, deletion)
        return deletionOutcome(text, false, deletion)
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
        const selection = e.ownerDocument.getSelection()
        if (!selection?.focusNode || !e.contains(selection.focusNode)) return false
        const line = caretLine(e)
        if (!line) return false
        const text = line.text + "\n"
        // A line inside a block is deleted on its own, including the hard
        // break that belongs to it. Only a whole block keeps the page's
        // block-level delete channel.
        if (!line.wholeBlock) {
            const [startNode, startOffset] = lineWiseStart(line)
            const [endNode, endOffset] = lineWiseEnd(line)
            if (!startNode || !endNode ||
                !e.contains(startNode) || !e.contains(endNode)) return false
            selection.setBaseAndExtent(startNode, startOffset, endNode, endOffset)
            const point = {
                block: line.block,
                offset: line.firstInBlock ? line.start : line.start - 1,
            }
            const deletion = deleteRichSelection(e,
                () => e.ownerDocument.execCommand("delete"))
            keepChangeCaret(e, point, deletion)
            return deletionOutcome(text, true, deletion)
        }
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
    } else if (line.wholeBlock) {
        // Select the block's text, not the block element: model-owned
        // editors can turn an element-level selection into an extra empty
        // paragraph, leaving two blank lines where cc should leave one.
        const [startNode, startOffset] = lineContentStart(line)
        const [endNode, endOffset] = lineContentEnd(line)
        if (!startNode || !endNode ||
            !e.contains(startNode) || !e.contains(endNode)) return false
        selection.setBaseAndExtent(startNode, startOffset, endNode, endOffset)
    } else {
        // Keep the hard break that ends the line: cc leaves an empty line
        // for the replacement text, not a merged neighbour.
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
