/** Vim's one-character motions and replacements: f/t/F/T, ; and ,, r,
 * and the dfx/ctx operator forms via the editorchar capture mode. */

import { applyToElem, isTextInput } from "../editor_utils"
import { Snapshot } from "./surface/contract"
import { surfaceFor } from "./surface/resolver"
import { inputCaret } from "./caret"
import { vimFindTarget } from "./text"
import {
    blockCaret,
    blockPointToDom,
    setBlockCaret,
} from "./dom"
import { siteKeyOnly, siteReplaceText } from "./sites"
import { moveMirrorTo } from "./motion"
import {
    applyOperatorSelection,
    cancelOperator,
    EditorOutcome,
    pendingOperator,
} from "./operator"
import { revealCaret } from "./reveal"

/** The character command armed by f/t/F/T/r, completed by the
 * editorchar capture mode. */
let pendingCharKind: "f" | "t" | "F" | "T" | "r" | null = null

/** The last f/t/F/T per editor, for ; and ,. */
const lastFind = new WeakMap<HTMLElement, { char: string, kind: "f" | "t" | "F" | "T" }>()

function armChar(e: HTMLElement, kind: "f" | "t" | "F" | "T" | "r"): boolean {
    if (!e) return false
    if (e.isContentEditable) {
        const selection = e.ownerDocument.getSelection()
        if (!selection?.focusNode || !e.contains(selection.focusNode)) return false
    } else if (!applyToElem(e, input =>
        isTextInput(input))) {
        return false
    }
    pendingCharKind = kind
    return true
}

/** Vim f: wait for the character to move to its next occurrence. */
export const vim_find = (e: HTMLElement) => armChar(e, "f")

/** Vim t: wait for the character to stop just before its occurrence. */
export const vim_till = (e: HTMLElement) => armChar(e, "t")

/** Vim F: like f, to the previous occurrence. */
export const vim_find_backward = (e: HTMLElement) => armChar(e, "F")

/** Vim T: like t, to the previous occurrence. */
export const vim_till_backward = (e: HTMLElement) => armChar(e, "T")

/** Vim r: wait for the character to replace the one under the caret. */
export const vim_replace = (e: HTMLElement) => armChar(e, "r")

/** One f/t/F/T move over a snapshot. `repeat` is ; / , semantics. */
export function findOffset(
    snap: Snapshot,
    char: string,
    kind: "f" | "t" | "F" | "T",
    repeat = false,
): number | null {
    return vimFindTarget(
        snap.text(),
        snap.selection.head,
        char,
        kind,
        repeat,
    )
}

/** The range an operator applies to for an f/t/F/T target. Vim's f/F
 * include the found character, t/T stop before it; in this insertion
 * point model that means the target's neighbouring offset on the far
 * side. A target equal to the caret is a zero-width motion, which Vim
 * aborts. */
export function findOperatorRange(
    caret: number,
    target: number,
    kind: "f" | "t" | "F" | "T",
): [number, number] | null {
    if (target === caret) return null
    return kind === "f" || kind === "t"
        ? [caret, target + 1]
        : [target, caret + 1]
}

/** Apply the character captured by the editorchar mode, running the
 * command that armed it. The code point arrives as a string: the
 * commandline frame forwards editor functions as strings. When an
 * operator is pending (dfx, ctx), the captured character is its
 * motion instead of a plain move. */
export function vim_char_apply(
    e: HTMLElement,
    code?: string,
): boolean | Promise<boolean> | EditorOutcome | null {
    const kind = pendingCharKind
    pendingCharKind = null
    if (!e || code === undefined || !kind) return false
    const char = String.fromCodePoint(Number(code))
    if (kind === "r") return replaceChar(e, char)
    const kind4 = kind
    const operator = pendingOperator(e)
    const move = (text: string, caret: number, repeat: boolean) => {
        const target = vimFindTarget(text, caret, char, kind4, repeat)
        if (target === null) return null
        lastFind.set(e, { char, kind: kind4 })
        return target
    }
    const abort = () => {
        cancelOperator(e)
        return false
    }
    if (e.isContentEditable) {
        if (!operator) {
            // The contract-shaped half of this lane: a block-local move writes
            // back through the surface's `setCaretInBlock`, so it never pays a
            // whole-editor pass. The operator range below stays on its native
            // BlockPoint channel by the M3b decision.
            const surface = surfaceFor(e)
            if (!surface) return abort()
            const block = surface.snapshot().caretBlock
            const target = move(block.text, block.caret, false)
            if (target === null) return abort()
            if (!surface.setCaretInBlock?.(block.id, target)) return abort()
            revealCaret(e)
            return true
        }
        const model = blockCaret(e)
        if (!model) return abort()
        const target = move(model.text, model.textOffset, false)
        if (target === null) return abort()
        const range = findOperatorRange(model.textOffset, target, kind4)
        if (!range) return abort()
        const [startNode, startOffset] = blockPointToDom(model.block, range[0])
        const [endNode, endOffset] = blockPointToDom(model.block, range[1])
        if (!startNode || !endNode || !e.contains(startNode) || !e.contains(endNode))
            return abort()
        const selection = e.ownerDocument.getSelection()
        selection.setBaseAndExtent(startNode, startOffset, endNode, endOffset)
        return applyOperatorSelection(e, operator, () =>
            setBlockCaret(e, { block: model.block, offset: model.textOffset }))
    }
    const surface = surfaceFor(e)
    if (siteKeyOnly(e) && !surface) {
        return applyToElem(e, input => {
            if (!isTextInput(input)) return false
            if (input.selectionStart === null) return false
            const caret = inputCaret(input)
            const target = move(input.value, caret, false)
            if (target === null) return abort()
            if (!operator) return moveMirrorTo(e, input, target)
            const range = findOperatorRange(caret, target, kind4)
            if (!range) return abort()
            input.setSelectionRange(range[0], range[1])
            return applyOperatorSelection(e, operator, () =>
                input.setSelectionRange(caret, caret))
        })
    }
    if (!surface) return false
    const snap = surface.snapshot()
    const caret = snap.selection.head
    const target = findOffset(snap, char, kind4)
    if (target === null) return abort()
    lastFind.set(e, { char, kind: kind4 })
    if (!operator) {
        surface.setSelection(target, target)
        return true
    }
    const range = findOperatorRange(caret, target, kind4)
    if (!range) return abort()
    if (!surface.setSelection(range[0], Math.min(range[1], snap.text().length)))
        return abort()
    return applyOperatorSelection(e, operator, () => {
        surface.setSelection(caret, caret)
    })
}

/** Forget an armed character command: Escape or a non-character key.
 * Cancels a pending operator too: d f Escape must leave neither the
 * capture nor the operator armed. */
export function vim_char_cancel(_e?: HTMLElement): boolean {
    pendingCharKind = null
    cancelOperator()
    return true
}

/** Vim ;: repeat the last f/t/F/T in its original direction, moving
 * past the occurrence a t/T already sits next to. */
export const vim_find_repeat = (e: HTMLElement) => findRepeat(e, false)

/** Vim ,: repeat the last find in the opposite direction, every time -
 * enough presses walk past the original starting point. */
export const vim_find_repeat_reverse = (e: HTMLElement) => findRepeat(e, true)

function findRepeat(e: HTMLElement, reverse: boolean): boolean {
    if (!e) return false
    const find = lastFind.get(e)
    if (!find) return false
    const flip: Record<"f" | "t" | "F" | "T", "f" | "t" | "F" | "T"> = {
        f: "F", t: "T", F: "f", T: "t",
    }
    // ; always repeats the original direction and , always the opposite
    // one; the stored find is never rewritten, so , keeps walking past
    // the original starting point instead of toggling back.
    const kind = reverse ? flip[find.kind] : find.kind
    if (e.isContentEditable) {
        const model = blockCaret(e)
        if (!model) return false
        const target = vimFindTarget(model.text, model.textOffset, find.char, kind, true)
        if (target === null) return false
        if (!setBlockCaret(e, { block: model.block, offset: target })) return false
        revealCaret(e)
        return true
    }
    const surface = surfaceFor(e)
    if (siteKeyOnly(e) && !surface) {
        return applyToElem(e, input => {
            if (!isTextInput(input)) return false
            if (input.selectionStart === null) return false
            const caret = inputCaret(input)
            const target = vimFindTarget(input.value, caret, find.char, kind, true)
            if (target === null) return false
            return moveMirrorTo(e, input, target)
        })
    }
    if (!surface) return false
    const target = findOffset(surface.snapshot(), find.char, kind, true)
    if (target === null) return false
    surface.setSelection(target, target)
    return true
}

/** The one-character replacement over a snapshot, or null when there is no
 * replaceable character (the caret is at the end or on a hard break). A
 * replacement may itself be multiple UTF-16 units (an astral character), so
 * the caret lands after all of it. */
export function replaceCharPlan(
    snap: Snapshot,
    char: string,
): { from: number; to: number; text: string; caret: number } | null {
    const text = snap.text()
    const caret = snap.selection.head
    if (caret >= text.length || text[caret] === "\n") return null
    return {
        from: caret,
        to: caret + 1,
        text: char,
        caret: caret + char.length,
    }
}

/** Vim r: replace the character under the caret, keeping surrounding
 * formatting. Line breaks are not replaceable: that would join lines. */
function replaceChar(
    e: HTMLElement,
    char: string,
): boolean | Promise<boolean> {
    if (e.isContentEditable) {
        const model = blockCaret(e)
        if (!model) return false
        const at = model.textOffset
        if (at >= model.text.length || model.text[at] === "\n") return false
        const start = blockPointToDom(model.block, at)
        const end = blockPointToDom(model.block, at + 1)
        if (!start[0] || !end[0]) return false
        const selection = e.ownerDocument.getSelection()
        selection.setBaseAndExtent(start[0], start[1], end[0], end[1])
        const site = siteReplaceText(e, char)
        if (site !== null) return site
        return e.ownerDocument.execCommand("insertText", false, char)
    }
    const surface = surfaceFor(e)
    if (siteKeyOnly(e) && !surface) {
        return applyToElem(e, input => {
            if (!isTextInput(input)) return false
            if (input.selectionStart === null) return false
            const caret = inputCaret(input)
            if (caret >= input.value.length || input.value[caret] === "\n") return false
            input.setSelectionRange(caret, caret + 1)
            return input.ownerDocument.execCommand("insertText", false, char)
        })
    }
    if (!surface) return false
    const plan = replaceCharPlan(surface.snapshot(), char)
    if (!plan) return false
    const result = surface.apply({
        from: plan.from,
        to: plan.to,
        text: plan.text,
        select: { anchor: plan.caret },
        label: "r",
    })
    return result.applied
}

