/** Built-in motions and the shared motion helpers for the opt-in Vim editor.
 *
 * The commands now read and move through the editor adapter; the pure offset
 * helpers remain for the plan tests and the adapter conformance suite.
 */

import type { Motion } from "../editor/contract"
import { CommandContext, Outcome, done } from "./command"
import { inputCaret } from "./caret"
import { Snapshot } from "./surface/contract"
import { lineBounds, motionTarget, vimMotions, vimWordTarget } from "./text"
import { dispatchSyntheticKey } from "./dom/keys"

/** Move a mirror input's real caret to a text-model offset. Ace keeps its
 * own selection behind a textarea that only mirrors the visible line, so
 * setting the textarea selection does nothing. Arrow keys do reach its
 * model; use one per character while the target stays on the mirrored
 * line. Off the line (or off the mirror), return false so the caller can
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

function move(ctx: CommandContext, motion: Motion): Outcome {
    const adapter = ctx.adapter
    if (!adapter) return done(false)
    return done(adapter.move(motion, ctx.count, false))
}

export function vim_motion(
    ctx: CommandContext,
    motion?: string,
): Outcome {
    const name = motion ?? ctx.args[0]
    if (!name || !vimMotions.has(name)) return done(false)
    return move(ctx, name as Motion)
}

/** Move one character to the right, as in Vim's `l`. */
export function vim_forward_char(ctx: CommandContext): Outcome {
    return move(ctx, "forward_char")
}

/** Move one character to the left, as in Vim's `h`. */
export function vim_backward_char(ctx: CommandContext): Outcome {
    return move(ctx, "backward_char")
}

/** Move to the next logical line at the same column, as in Vim's `j`. */
export function vim_next_line(ctx: CommandContext): Outcome {
    return move(ctx, "next_line")
}

/** Move to the previous logical line at the same column, as in Vim's `k`. */
export function vim_previous_line(ctx: CommandContext): Outcome {
    return move(ctx, "previous_line")
}

/** Move to the start of the next word, as in Vim's `w`. */
export function vim_forward_word(ctx: CommandContext): Outcome {
    return move(ctx, "forward_word")
}

/** Move to the start of this or the preceding word, as in Vim's `b`. */
export function vim_backward_word(ctx: CommandContext): Outcome {
    return move(ctx, "backward_word")
}
