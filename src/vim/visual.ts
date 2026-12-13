/** Visual-mode helpers for the Vim editor layer: motions, text objects,
 * line selections and the visual delete/yank/change/put commands.
 * Re-exported by `editor.ts`, which keeps the `text.*` command surface
 * unchanged. */

import { isTextInput } from "../editor_utils"
import { sessionFor } from "./editor_session"
import { keyOnlyInput } from "./native_lane"
import { inputSelectionEnds } from "./caret"
import {
    lineBounds,
    motionTarget,
    vimMotions,
} from "./text"
import {
    blockCaret,
    blockMotionTarget,
    blockPointToDom,
} from "./dom/model"
import { dispatchSyntheticKey } from "./dom/keys"
import { revealCaret } from "./reveal"
import {
    extendSelection,
    swappedSelection,
    visualMoveTarget,
} from "./visual/selection"
import { isDomEditor } from "./native_selection"
export * from "./visual/selection"
export * from "./visual/line"
import { moveMirrorSelectionTo } from "./visual/mirror"
export * from "./visual/objects"
export * from "./visual/edits"

/** Extend the active visual selection to a Vim motion target. */
export function visual_motion(e: HTMLElement, motion?: string): boolean {
    if (!e || !motion || !vimMotions.has(motion)) return false
    if (isDomEditor(e)) {
        // Recorded deferral (EDITING_SURFACE_TARGET §5.1): the block-local
        // motion family stays on its native BlockPoint channel. Its target
        // is computed over the caret's block (`blockMotionTarget`), and
        // routing the range through `setSelection` would price every press
        // at a whole-editor `editorText` pass - the C2 regression. The
        // surface contract's block-scoped write is a caret, not a range.
        const selection = e.ownerDocument.getSelection()
        if (!selection?.anchorNode || !selection.focusNode ||
            !e.contains(selection.anchorNode) || !e.contains(selection.focusNode)) return false
        const { anchorNode, anchorOffset } = selection
        const model = blockCaret(e)
        if (!model) return false
        const point = blockMotionTarget(e, model, motion)
        if (point === null ||
            (point.block === model.block && point.offset === model.textOffset))
            return false
        const [focusNode, focusOffset] = blockPointToDom(point.block, point.offset)
        if (!focusNode || !e.contains(focusNode)) return false
        // The anchor endpoint stays where it is; only the focus moves.
        selection.setBaseAndExtent(anchorNode, anchorOffset, focusNode, focusOffset)
        revealCaret(e)
        return true
    }
    const native = keyOnlyInput(e, input => {
        if (!isTextInput(input)) return false
        if (input.selectionStart === null || input.selectionEnd === null) return false
        const { focus } = inputSelectionEnds(input)
        const target = motionTarget(input.value, focus, motion)
        if (target === null || target === focus) return false
        return moveMirrorSelectionTo(e, input, target)
    })
    if (native.handled) return native.value
    const surface = sessionFor(e).surface
    if (!surface) return false
    const snap = surface.snapshot()
    const target = motionTarget(snap.text(), snap.selection.head, motion)
    if (target === null || target === snap.selection.head) return false
    const { anchor, head } = extendSelection(snap, target)
    return surface.setSelection(anchor, head)
}

function visualMove(e: HTMLElement, direction: "forward" | "backward", unit: "character" | "line"): boolean {
    if (!e) return false
    if (isDomEditor(e)) {
        // Recorded deferral (§5.1): the browser's own `selection.modify` is
        // the visual-line channel (`l`/`h`/`j`/`k` over wrapped rendering and
        // pills). A snapshot's logical lines cannot reproduce it, and the
        // block-model fallback is already the native BlockPoint lane.
        const selection = e.ownerDocument.getSelection()
        if (!selection?.anchorNode || !e.contains(selection.anchorNode)) return false
        const { anchorNode, anchorOffset, focusNode, focusOffset } = selection
        const model = unit === "character" ? blockCaret(e) : null
        selection.modify("extend", direction, unit)
        const unchanged = selection.focusNode === focusNode &&
            selection.focusOffset === focusOffset
        if (!selection.focusNode || !e.contains(selection.focusNode)) {
            selection.setBaseAndExtent(anchorNode, anchorOffset, focusNode, focusOffset)
            return false
        }
        if (unit === "character" && model) {
            const landed = blockCaret(e)
            if (unchanged || (landed?.block === model.block &&
                landed.textOffset === model.textOffset)) {
                // The browser cannot step across a pill's invisible chrome;
                // extend in the block text model instead.
                const [lineStart, lineEnd] = lineBounds(model.text, model.textOffset)
                const target = direction === "forward"
                    ? Math.min(lineEnd, model.textOffset + 1)
                    : Math.max(lineStart, model.textOffset - 1)
                const [node, offset] = target === model.textOffset
                    ? [focusNode, focusOffset]
                    : blockPointToDom(model.block, target)
                if (!node || !e.contains(node)) return false
                selection.setBaseAndExtent(anchorNode, anchorOffset, node, offset)
            }
        }
        revealCaret(e)
        return true
    }
    const native = keyOnlyInput(e, input => {
        if (!isTextInput(input)) return false
        const { selectionStart: start, selectionEnd: end, selectionDirection } = input
        if (start === null || end === null) return false
        const focus = selectionDirection === "backward" ? start : end
        if (unit === "line")
            return dispatchSyntheticKey(e, {
                key: direction === "forward" ? "ArrowDown" : "ArrowUp",
                shiftKey: true,
            })
        return moveMirrorSelectionTo(e, input,
            Math.max(0, Math.min(input.value.length,
                focus + (direction === "forward" ? 1 : -1))))
    })
    if (native.handled) return native.value
    const surface = sessionFor(e).surface
    if (!surface) return false
    const snap = surface.snapshot()
    const target = visualMoveTarget(snap, direction, unit)
    return surface.setSelection(snap.selection.anchor, target)
}

export const visual_forward_char = (e: HTMLElement) => visualMove(e, "forward", "character")
export const visual_backward_char = (e: HTMLElement) => visualMove(e, "backward", "character")
export const visual_next_line = (e: HTMLElement) => visualMove(e, "forward", "line")
export const visual_previous_line = (e: HTMLElement) => visualMove(e, "backward", "line")

/** Swap the active and fixed ends of an editor visual selection. */
export function visual_swap_ends(e: HTMLElement): boolean {
    if (!e) return false
    if (isDomEditor(e)) {
        const selection = e.ownerDocument.getSelection()
        // Both ends must already belong to the editor: the surface maps a
        // selection whose anchor sits outside it to the caret, which would
        // turn this swap into a collapse. Keep the lane's decline.
        if (!selection?.anchorNode || !selection.focusNode ||
            !e.contains(selection.anchorNode) || !e.contains(selection.focusNode)) return false
        const surface = sessionFor(e).surface
        if (!surface) {
            // A contenteditable whose block model cannot read the caret keeps
            // the pre-surface node swap.
            selection.setBaseAndExtent(
                selection.focusNode, selection.focusOffset,
                selection.anchorNode, selection.anchorOffset,
            )
            return true
        }
        const { anchor, head } = swappedSelection(surface.snapshot())
        return surface.setSelection(anchor, head)
    }
    const surface = sessionFor(e).surface
    if (!surface) return false
    const { anchor, head } = swappedSelection(surface.snapshot())
    return surface.setSelection(anchor, head)
}

