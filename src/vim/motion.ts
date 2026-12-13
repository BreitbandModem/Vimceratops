/** Caret motions for the opt-in Vim editor layer: character and line
 * moves that keep the browser's own rich-text caret, plus the block-model
 * motions shared with visual mode. Re-exported by `editor.ts`. */

import { isTextInput } from "../editor_utils"
import { EditingSurface, Snapshot } from "./surface/contract"
import { sessionFor } from "./editor_session"
import { keyOnlyInput } from "./native_lane"
import { inputCaret } from "./caret"
import { lineBounds, motionTarget, vimMotions, vimWordTarget } from "./text"
import {
    blockCaret,
    blockMotionTarget,
    blockPointToDom,
    blockWordStartTarget,
    setBlockCaret,
} from "./dom/model"
import {
    dispatchSyntheticKey,
} from "./dom/keys"
import {
    dispatchPreferredSiteKey,
    dispatchSiteBoundaryKey,
    setSiteCaret,
    siteMotionTarget,
} from "./sites/policies"
import { semanticKeyForMotion } from "./sites/keys"
import { revealCaret } from "./reveal"

/** Move a mirror input's real caret to a text-model offset. Ace keeps its
 * own selection behind a textarea that only mirrors the visible line, so
 * setting the textarea selection does nothing. Arrow keys do reach its
 * model; use one per character while the target stays on the mirrored
 * line. Off the line (or off the mirror), return false so the router can
 * send the page's own semantic key. */
export function moveMirrorTo(
    e: HTMLElement,
    input: HTMLInputElement | HTMLTextAreaElement,
    target: number,
): boolean {
    const caret = inputCaret(input)
    if (target === caret) return false
    const [lineStart, lineEnd] = lineBounds(input.value, caret)
    if (target < lineStart || target > lineEnd) return false
    const key = target > caret ? "ArrowRight" : "ArrowLeft"
    for (let steps = Math.abs(target - caret); steps > 0; steps--)
        dispatchSyntheticKey(e, key)
    return true
}

/** The target offset of a motion over a snapshot, or null when the motion
 * has no answer (unknown motion, unmatched bracket). Single-step: counts are
 * the router's business. */
export function motionOffset(snap: Snapshot, motion: string): number | null {
    return motionTarget(snap.text(), snap.selection.head, motion)
}

/** The start of the next/previous Vim word over a snapshot. */
export function wordStartOffset(
    snap: Snapshot,
    direction: "forward" | "backward",
): number {
    return vimWordTarget(snap.text(), snap.selection.head, direction)
}

/** One character to the right or left, clamped to the text edges. */
export function charOffset(
    snap: Snapshot,
    direction: "forward" | "backward",
): number {
    const caret = snap.selection.head
    return direction === "forward"
        ? Math.min(caret + 1, snap.text().length)
        : Math.max(caret - 1, 0)
}

/** Next/previous logical line at the caret's column, with the same
 * arithmetic as the old per-line caret moves. */
export function lineOffset(
    snap: Snapshot,
    direction: "forward" | "backward",
): number {
    return direction === "forward" ? nextLineOffset(snap) : previousLineOffset(snap)
}

function previousLineOffset(snap: Snapshot): number {
    const text = snap.text()
    const caret = snap.selection.head
    const leftNewLinePos = text.slice(0, caret).lastIndexOf("\n")
    if (leftNewLinePos === -1) return caret
    const width = caret - leftNewLinePos
    const previousLeftNewLinePos = text.slice(0, leftNewLinePos).lastIndexOf("\n")
    return previousLeftNewLinePos + width < leftNewLinePos
        ? previousLeftNewLinePos + width
        : leftNewLinePos
}

function nextLineOffset(snap: Snapshot): number {
    const text = snap.text()
    const caret = snap.selection.head
    const leftNewLinePos = text.slice(0, caret).lastIndexOf("\n")
    const width = leftNewLinePos !== -1 ? caret - leftNewLinePos : caret + 1
    const rightNewLinePos = text.indexOf("\n", caret)
    let position: number
    if (rightNewLinePos === -1) {
        position = caret
    } else {
        const nextRightNewLinePos = text.indexOf("\n", rightNewLinePos + 1)
        position = nextRightNewLinePos === -1 ||
            rightNewLinePos + width < nextRightNewLinePos
            ? rightNewLinePos + width
            : nextRightNewLinePos
    }
    return Math.min(position, text.length)
}

export function vim_motion(e: HTMLElement, motion?: string): boolean {
    if (!e || !motion || !vimMotions.has(motion)) return false
    if (sessionFor(e).kind === "dom") {
        const model = blockCaret(e)
        if (!model) return false
        // A windowed site model cannot answer document-edge motions; let
        // the page's own caret do it where the policy says so.
        const semantic = semanticKeyForMotion(motion)
        if (semantic && dispatchPreferredSiteKey(e, semantic)) return true
        // Multi-root editors get paragraph/document walks across their
        // editing units before the block-local model runs.
        const sitePoint = siteMotionTarget(e, model, motion)
        if (sitePoint) {
            if (!setSiteCaret(e, sitePoint)) return false
            revealCaret(e)
            return true
        }
        const point = blockMotionTarget(e, model, motion)
        if (point === null ||
            (point.block === model.block && point.offset === model.textOffset))
            return false
        if (!setBlockCaret(e, point)) return false
        revealCaret(e)
        return true
    }
    // Key-only targets *without* a model surface (Ace's hidden textarea
    // today, Docs' mirror) cannot answer a motion by moving their mirrored
    // selection. Move their real caret by arrows while the target is on the
    // mirrored line; otherwise let the router send the page's own key. An
    // Ace model surface takes precedence and answers from the real document.
    const native = keyOnlyInput(e, input => {
        if (!isTextInput(input)) return false
        if (input.selectionStart === null || input.selectionEnd === null) return false
        const caret = inputCaret(input)
        const target = motionTarget(input.value, caret, motion)
        if (target === null || target === caret) return false
        return moveMirrorTo(e, input, target)
    })
    if (native.handled) return native.value
    const surface = sessionFor(e).surface
    if (!surface) return false
    const snap = surface.snapshot()
    const target = motionOffset(snap, motion)
    if (target === null) return false
    // A surface that can answer the motion is authoritative even when the
    // target is the current caret: returning false would let the router send
    // a key-only native fallback (Home for `^`), which is not the same move.
    return surface.setSelection(target, target)
}

// Vim's lowercase word: letters/digits/underscore or a punctuation run.
function moveWordStart(e: HTMLElement, direction: "forward" | "backward"): boolean {
    if (!e) return false
    if (sessionFor(e).kind === "dom") {
        const model = blockCaret(e)
        if (!model) return false
        const point = blockWordStartTarget(e, model, direction)
        if (!point || !setBlockCaret(e, point)) return false
        revealCaret(e)
        return true
    }
    const native = keyOnlyInput(e, input => {
        if (!isTextInput(input)) return false
        if (input.selectionStart === null || input.selectionEnd === null) return false
        const caret = inputCaret(input)
        const target = vimWordTarget(input.value, caret, direction)
        if (target === caret) return false
        return moveMirrorTo(e, input, target)
    })
    if (native.handled) return native.value
    const surface = sessionFor(e).surface
    if (!surface) return false
    const snap = surface.snapshot()
    const target = wordStartOffset(snap, direction)
    // As with vim_motion: a real no-op on a surface must not reroute to the
    // key-only native fallback.
    return surface.setSelection(target, target)
}

/** Move to the start of the next word, as in Vim's `w`. */
export const vim_forward_word = (e: HTMLElement) =>
    moveWordStart(e, "forward")

/** Move to the start of this or the preceding word, as in Vim's `b`. */
export const vim_backward_word = (e: HTMLElement) =>
    moveWordStart(e, "backward")

/** The caret's viewport rect, or null where layout is unavailable. Used to
 * tell a real visual-line move from selection.modify clamping to the start
 * of the current line at a block edge. */
function caretRect(e: HTMLElement): DOMRect | null {
    const selection = e.ownerDocument.getSelection()
    if (!selection?.focusNode) return null
    const range = e.ownerDocument.createRange()
    range.setStart(selection.focusNode, selection.focusOffset)
    range.collapse(true)
    const rect = range.getBoundingClientRect()
    if (!rect || (!rect.height && !rect.width && !rect.top && !rect.left))
        return null
    return rect
}

/** Move one character in the block text model, stopping at the line edges.
 * Used when the browser's own character motion cannot cross a pill's
 * non-editable chrome or an invisible word joiner. */
function moveBlockChar(
    e: HTMLElement,
    model: NonNullable<ReturnType<typeof blockCaret>>,
    direction: "forward" | "backward",
): boolean {
    const [lineStart, lineEnd] = lineBounds(model.text, model.textOffset)
    const target = direction === "forward"
        ? Math.min(lineEnd, model.textOffset + 1)
        : Math.max(lineStart, model.textOffset - 1)
    if (target === model.textOffset) return false
    const [node] = blockPointToDom(model.block, target)
    if (!node || !e.contains(node)) return false
    setBlockCaret(e, { block: model.block, offset: target })
    revealCaret(e)
    return true
}

/** Move the browser's own caret in a rich-text field, or the plain
 * selection in an input/textarea. */
function moveCaret(
    e: HTMLElement,
    direction: "forward" | "backward",
    granularity: "character" | "line",
    plain: (surface: EditingSurface) => boolean,
): boolean {
    if (!e || sessionFor(e).kind !== "dom") {
        const native = keyOnlyInput(e, input => {
            if (!isTextInput(input))
                return false
            if (input.selectionStart === null || input.selectionEnd === null) return false
            // The mirrored value cannot represent a line move, so let
            // the page's own ArrowDown/ArrowUp keep the column.
            if (granularity === "line")
                return dispatchSyntheticKey(e,
                    direction === "forward" ? "ArrowDown" : "ArrowUp")
            return moveMirrorTo(e, input,
                Math.max(0, Math.min(input.value.length,
                    inputCaret(input) + (direction === "forward" ? 1 : -1))))
        })
        if (native.handled) return native.value
        const surface = sessionFor(e).surface
        if (!surface) return false
        return plain(surface)
    }
    const selection = e.ownerDocument.getSelection()
    if (!selection?.anchorNode || !e.contains(selection.anchorNode)) return false
    const node = selection.anchorNode
    const offset = selection.anchorOffset
    const focus = selection.focusNode
    const focusOffset = selection.focusOffset
    const before = granularity === "line" ? caretRect(e) : null
    const characterModel = granularity === "character" ? blockCaret(e) : null
    selection.modify("move", direction, granularity)
    if (!selection.anchorNode || !e.contains(selection.anchorNode)) {
        selection.setBaseAndExtent(node, offset, node, offset)
        return false
    }
    const unchanged =
        selection.anchorNode === node && selection.anchorOffset === offset &&
        selection.focusNode === focus && selection.focusOffset === focusOffset
    // selection.modify("line") clamps to the current line's start or end
    // instead of declining, which looks like a move on a wrapped single-line
    // block. A real line move changes the caret's vertical position.
    const after = granularity === "line" ? caretRect(e) : null
    const sameLine = !!before && !!after &&
        Math.abs(before.top - after.top) < 1 &&
        Math.abs(before.bottom - after.bottom) < 1
    if (unchanged) {
        // Firefox cannot step across a pill's word joiner or non-editable
        // chrome; move in the block text model instead.
        if (characterModel && moveBlockChar(e, characterModel, direction))
            return true
        selection.setBaseAndExtent(node, offset, node, offset)
        return false
    }
    if (granularity === "character" && characterModel) {
        // The caret may have landed inside invisible chrome without moving
        // in text terms. Treat that as no move and use the text model.
        const landed = blockCaret(e)
        if (landed?.block === characterModel.block &&
            landed.textOffset === characterModel.textOffset) {
            if (moveBlockChar(e, characterModel, direction)) return true
            selection.setBaseAndExtent(node, offset, node, offset)
            return false
        }
    }
    if (sameLine) {
        // Firefox can stop at the current line's edge instead of moving to
        // the next visual line when the caret sits at that edge (a wrapped
        // line's start is the common case). Step one character to enter the
        // neighbouring visual line before deciding the block is done.
        selection.modify("move", direction, "character")
        if (!selection.anchorNode || !e.contains(selection.anchorNode)) {
            selection.setBaseAndExtent(node, offset, node, offset)
            return false
        }
        const stepped = caretRect(e)
        if (stepped &&
            (Math.abs(before.top - stepped.top) >= 1 ||
             Math.abs(before.bottom - stepped.bottom) >= 1))
            return true
        selection.setBaseAndExtent(node, offset, node, offset)
        return false
    }
    return true
}

const forwardChar = (surface: EditingSurface): boolean => {
    const target = charOffset(surface.snapshot(), "forward")
    surface.setSelection(target, target)
    return true
}

const backwardChar = (surface: EditingSurface): boolean => {
    const target = charOffset(surface.snapshot(), "backward")
    surface.setSelection(target, target)
    return true
}

const previousLine = (surface: EditingSurface): boolean => {
    const target = lineOffset(surface.snapshot(), "backward")
    surface.setSelection(target, target)
    return true
}

const nextLine = (surface: EditingSurface): boolean => {
    const target = lineOffset(surface.snapshot(), "forward")
    surface.setSelection(target, target)
    return true
}

/** Move one character to the right, as in Vim's `l`. */
export const vim_forward_char = (e: HTMLElement) => {
    const moved = moveCaret(e, "forward", "character", forwardChar)
    if (moved) revealCaret(e)
    return moved
}

/** Move one character to the left, as in Vim's `h`. */
export const vim_backward_char = (e: HTMLElement) => {
    const moved = moveCaret(e, "backward", "character", backwardChar)
    if (moved) revealCaret(e)
    return moved
}

/** Move to the next logical line at the same column, as in Vim's `j`.
 * Within a block the browser moves visual lines; at a block boundary the
 * page's own ArrowDown crosses blocks and preserves the column. */
export const vim_next_line = (e: HTMLElement) => {
    const moved = moveCaret(e, "forward", "line", nextLine) ||
        dispatchSiteBoundaryKey(e, "forward")
    if (moved) revealCaret(e)
    return moved
}

/** Move to the previous logical line at the same column, as in Vim's `k`.
 * At a block boundary the page's own ArrowUp does the cross-block move. */
export const vim_previous_line = (e: HTMLElement) => {
    const moved = moveCaret(e, "backward", "line", previousLine) ||
        dispatchSiteBoundaryKey(e, "backward")
    if (moved) revealCaret(e)
    return moved
}
