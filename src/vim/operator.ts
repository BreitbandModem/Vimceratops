/** Operator state for the Vim editor layer: the pending d/c/y, the
 * dispatcher that applies it to a motion or text object, and the shared
 * finish step used by both motion and find operators. */

import { applyToElem, isTextInput } from "../editor_utils"
import { state, type Register } from "../state"
import { Snapshot } from "./surface/contract"
import { sessionFor } from "./editor_session"
import { keyOnlyInput } from "./native_lane"
import {
    changeWordTarget,
    parenPair,
    quotePair,
    vimMotions,
} from "./text"
import {
    blockCaret,
    blockPointToDom,
} from "./dom/model"
import {
    keepChangeCaret,
    rangeStartPoint,
    selectedText,
    singleQuotePair,
    visualBackticks,
    visual_around_big_word,
    visual_around_brackets,
    visual_around_paragraph,
    visual_around_word,
    visual_backward_big_word,
    visual_delete,
    visual_forward_big_word,
    visual_inside_big_word,
    visual_inside_brackets,
    visual_inside_paragraph,
    visual_inside_word,
    visual_line_delete,
    visual_line_motion,
    visual_line_next,
    visual_line_start,
    visual_line_yank,
    visual_motion,
    visualTextObject,
    visualWord,
    visual_yank,
} from "./visual"
import { change_line, delete_line } from "./edit"
import { yankWholeLine } from "./yank"

import { isDomEditor } from "./native_selection"
/** Only one editor can be operator-pending at a time: the content state's
 * mode is global, so a single pending operator is enough. The state lives in
 * `state.operator` so mode transitions can clear it without importing this
 * module. */

/** Remember a pending operator for an editor. The count typed before the
 * operator (2dd) is carried until the motion arrives. */
export function startOperator(
    e: HTMLElement,
    operator: "d" | "c" | "y",
    count = 1,
) {
    state.operator = {
        element: e,
        operator,
        count: Math.max(1, count || 1),
    }
}

/** The pending operator for this editor, or null when none is armed.
 * Stale state for a removed or no-longer-focused editor is discarded. */
export function pendingOperator(e: HTMLElement): "d" | "c" | "y" | null {
    const pending = state.operator
    if (!pending) return null
    if (pending.element !== e || !pending.element.isConnected) {
        state.operator = null
        return null
    }
    return pending.operator
}

/** Forget a pending operator without editing the field. Without an
 * element, clear whatever is pending; with one, clear only its own. */
export function cancelOperator(e?: HTMLElement) {
    if (!e || state.operator?.element === e) state.operator = null
}

/** What an operator produced: the register text it yanked, deleted or
 * changed, labelled with the operator for the proxy's mode transition. */
export interface EditorOutcome {
    operator: "d" | "c" | "y"
    text: string
    linewise: boolean
}

/** The range `cw` selects over a snapshot: from the caret to the word's
 * change target, or null when the caret is already at it. */
export function changeWordRange(snap: Snapshot): [number, number] | null {
    const start = snap.selection.head
    const end = changeWordTarget(snap.text(), start)
    return end === start ? null : [start, end]
}

/** Apply a pending operator whose motion has already selected its
 * range: yank it and restore the caret, or delete it (keeping the
 * change start for c). Consumes the operator on every path. */
export function applyOperatorSelection(
    e: HTMLElement,
    operator: "d" | "c" | "y",
    restore: () => void,
    linewise = false,
): EditorOutcome | null {
    if (operator === "y") {
        const text = visual_yank(e)
        restore()
        cancelOperator(e)
        if (text === null) return null
        const yanked = linewise && !text.endsWith("\n") ? text + "\n" : text
        return { operator: "y", text: yanked, linewise }
    }
    const text = selectedText(e)
    if (text === null) {
        cancelOperator(e)
        return null
    }
    const changePoint = operator === "c" && isDomEditor(e) ? rangeStartPoint(e) : null
    const deletion = visual_delete(e)
    if (!deletion) {
        cancelOperator(e)
        return null
    }
    if (changePoint) keepChangeCaret(e, changePoint, deletion)
    cancelOperator(e)
    const deleted = linewise && !text.endsWith("\n") ? text + "\n" : text
    return { operator, text: deleted, linewise }
}

/** Begin an opt-in editor operator, completed by a motion or text object. */
export function operator_start(
    e: HTMLElement,
    operator?: string,
    count = 1,
): boolean {
    if (!e || (operator !== "d" && operator !== "c" && operator !== "y")) return false
    if (isDomEditor(e)) {
        const selection = e.ownerDocument.getSelection()
        if (!selection?.anchorNode || !e.contains(selection.anchorNode) || !selection.isCollapsed)
            return false
    } else {
        const native = keyOnlyInput(e, input =>
            isTextInput(input) &&
            input.selectionStart !== null && input.selectionStart === input.selectionEnd)
        if (native.handled) {
            if (!native.value) return false
        } else {
            const surface = sessionFor(e).surface
            if (!surface) return false
            const { anchor, head } = surface.snapshot().selection
            if (anchor !== head) return false
        }
    }
    startOperator(e, operator, count)
    return true
}

/** Cancel a pending operator without editing the field. */
export function operator_cancel(_e: HTMLElement): boolean {
    cancelOperator()
    return true
}

function selectChangeWord(e: HTMLElement): boolean {
    if (isDomEditor(e)) {
        const selection = e.ownerDocument.getSelection()
        if (!selection?.focusNode || !e.contains(selection.focusNode)) return false
        const model = blockCaret(e)
        if (!model) return false
        const end = changeWordTarget(model.text, model.textOffset)
        if (end === model.textOffset) return false
        const [node, offset] = blockPointToDom(model.block, end)
        if (!node || !e.contains(node)) return false
        selection.setBaseAndExtent(model.focusNode, model.focusOffset, node, offset)
        return true
    }
    const native = keyOnlyInput(e, input => {
        if (!isTextInput(input)) return false
        if (input.selectionStart === null) return false
        const start = input.selectionStart
        const end = changeWordTarget(input.value, start)
        if (end === start) return false
        input.setSelectionRange(start, end)
        return true
    })
    if (native.handled) return native.value
    const surface = sessionFor(e).surface
    if (!surface) return false
    const range = changeWordRange(surface.snapshot())
    return range ? surface.setSelection(range[0], range[1]) : false
}

/** Motion and text-object selectors for the operator dispatcher. */
const operatorMotions: Record<string, (e: HTMLElement) => boolean> = {
    w: e => visualWord(e, "forward"),
    b: e => visualWord(e, "backward"),
    big_word: visual_forward_big_word,
    backward_big_word: visual_backward_big_word,
    inside_parens: e => visualTextObject(e, parenPair, false),
    around_parens: e => visualTextObject(e, parenPair, true),
    inside_quotes: e => visualTextObject(e, quotePair, false),
    around_quotes: e => visualTextObject(e, quotePair, true),
    inside_single_quotes: e => visualTextObject(e, singleQuotePair, false),
    around_single_quotes: e => visualTextObject(e, singleQuotePair, true),
    inside_backticks: e => visualBackticks(e, false),
    around_backticks: e => visualBackticks(e, true),
    inside_brackets: visual_inside_brackets,
    around_brackets: visual_around_brackets,
    inside_word: visual_inside_word,
    around_word: visual_around_word,
    inside_big_word: visual_inside_big_word,
    around_big_word: visual_around_big_word,
    inside_paragraph: visual_inside_paragraph,
    around_paragraph: visual_around_paragraph,
}

/** Apply the pending operator to a Vim motion or text object. `count` is the
 * count typed after the operator (`d2w`); a count typed before it (`2dw`)
 * lives on the pending state, and Vim multiplies the two. */
export function operator_apply(
    e: HTMLElement,
    motion?: string,
    count = 1,
): EditorOutcome | null | Promise<EditorOutcome | null> {
    const operator = e && pendingOperator(e)
    if (!operator) return null
    const pendingCount = state.operator?.element === e ? state.operator.count : 1
    const repeat = Math.max(1, count || 1)
    const total = Math.max(1, pendingCount) * repeat
    // dgg/dG are linewise in Vim, unlike the characterwise document edges.
    // Reuse the visual-line selection machinery so the caret's whole line
    // goes with the range.
    if (operator === "d" &&
        (motion === "document_start" || motion === "document_end")) {
        cancelOperator(e)
        if (!visual_line_start(e)) return null
        if (!visual_line_motion(e, motion)) return null
        return Promise.resolve(visual_line_delete(e)).then(result =>
            result ? { operator: "d" as const, text: result.text, linewise: true } : null)
    }
    if (motion === "line") {
        if (total > 1) {
            // 2dd/d2d: select the counted lines with the visual-line model,
            // then delete/yank the range in one edit so undo is one step and
            // the register holds the whole range.
            cancelOperator(e)
            if (!visual_line_start(e)) return null
            for (let index = 1; index < total; index++)
                if (!visual_line_next(e)) break
            if (operator === "y") {
                const text = visual_line_yank(e)
                if (text === null) return null
                return { operator: "y", text, linewise: true }
            }
            const result = visual_line_delete(e)
            if (!result) return null
            if (typeof (result as Promise<Register | false>).then === "function")
                return (result as Promise<Register | false>).then(deleted =>
                    deleted
                        ? {
                            operator: operator as "d" | "c",
                            text: deleted.text,
                            linewise: true,
                        }
                        : null)
            return {
                operator: operator as "d" | "c",
                text: (result as Register).text,
                linewise: true,
            }
        }
        if (operator === "y") {
            const text = yankWholeLine(e)
            if (text === null) {
                // The yank failed: consume the pending operator, as Vim
                // cancels an operator whose motion fails.
                cancelOperator(e)
                return null
            }
            cancelOperator(e)
            return { operator: "y", text, linewise: true }
        }
        if (operator === "d") {
            const text = yankWholeLine(e)
            cancelOperator(e)
            if (!delete_line(e)) return null
            return { operator: "d", text: text ?? "", linewise: true }
        }
        if (operator === "c") {
            // cc empties the line for replacement; the proxy switches to
            // insert mode on the "c" result once the edit is done.
            const text = yankWholeLine(e)
            cancelOperator(e)
            if (!change_line(e)) return null
            return { operator: "c", text: text ?? "", linewise: true }
        }
        cancelOperator(e)
        return null
    }
    const selection = isDomEditor(e) ? e.ownerDocument.getSelection() : null
    const surface = selection ? null : sessionFor(e).surface
    const originalNode = selection?.anchorNode
    const originalOffset = selection?.anchorOffset
    const originalPosition = selection
        ? null
        : surface
            ? surface.snapshot().selection.head
            : applyToElem(e, input => input.selectionStart)
    // cw keeps trailing whitespace out of the selection, unlike dw.
    let selected = false
    if (total > 1) {
        // Repeated motions extend the same selection: visualWord and
        // visual_motion keep the anchor fixed and move the focus, so the
        // register text is one contiguous range.
        for (let index = 0; index < total; index++) {
            const step = operatorMotions[motion ?? ""]?.(e) ??
                (motion && vimMotions.has(motion)
                    ? visual_motion(e, motion)
                    : false)
            if (!step) break
            selected = true
        }
    } else if (operator === "c" && motion === "w") selected = selectChangeWord(e)
    // ci p/ca p leave the paragraph's final line ending in place, so the
    // replacement text gets a line of its own between the blank lines.
    else if (operator === "c" && motion === "inside_paragraph")
        selected = visual_inside_paragraph(e, true)
    // cap in a rich editor keeps the paragraph's block so insert mode has
    // somewhere to type, like cc does for a single line.
    else if (operator === "c" && motion === "around_paragraph")
        selected = isDomEditor(e)
            ? visual_inside_paragraph(e)
            : visual_around_paragraph(e, true)
    else if (motion)
        selected = operatorMotions[motion]?.(e) ??
            (vimMotions.has(motion) ? visual_motion(e, motion) : false)
    if (!selected) {
        cancelOperator(e)
        return null
    }
    return applyOperatorSelection(e, operator, () => {
        if (selection && originalNode)
            selection.setBaseAndExtent(originalNode, originalOffset, originalNode, originalOffset)
        else if (originalPosition !== null)
            surface
                ? surface.setSelection(originalPosition, originalPosition)
                : applyToElem(e, input =>
                    input.setSelectionRange(originalPosition, originalPosition))
    }, motion === "inside_paragraph" || motion === "around_paragraph")
}
