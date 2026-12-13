/** Yank helpers for the opt-in Vim editor layer. Re-exported by
 * `editor.ts`. */

import { isTextInput } from "../editor_utils"
import { sessionFor } from "./editor_session"
import { keyOnlyInput } from "./native_lane"
import { lineBounds } from "./text"
import {
    blockCaret,
    caretLine,
} from "./dom/model"
import { CommandContext, Outcome, yanked } from "./command"

/** The caret line's text plus its newline, for the operator's line form.
 * Still used by the pending-operator machinery until it migrates. */
export function yankWholeLine(e: HTMLElement): string | null {
    if (sessionFor(e).kind === "dom") {
        const line = caretLine(e)
        return line ? line.text + "\n" : null
    }
    const native = keyOnlyInput(e, input => {
        if (!isTextInput(input)) return null
        if (input.selectionStart === null) return null
        const start = input.value.lastIndexOf("\n", input.selectionStart - 1) + 1
        const newline = input.value.indexOf("\n", start)
        return input.value.slice(start, newline < 0 ? input.value.length : newline) + "\n"
    })
    if (native.handled) return native.value
    const surface = sessionFor(e).surface
    if (!surface) return null
    const snap = surface.snapshot()
    const text = snap.text()
    const start = Math.min(snap.selection.anchor, snap.selection.head)
    const lineStart = text.lastIndexOf("\n", start - 1) + 1
    const newline = text.indexOf("\n", lineStart)
    return text.slice(lineStart, newline < 0 ? text.length : newline) + "\n"
}

/** Y: yank from the caret to the logical line end, without its newline. */
export function yank_to_line_end(ctx: CommandContext): Outcome {
    const adapter = ctx.adapter
    if (!adapter) return { ok: false, mode: "normal" }
    const selected = adapter.move("line_end", 1, true)
    const text = selected ? adapter.selectionText() : null
    adapter.collapseSelection("start")
    return text === null
        ? { ok: false, mode: "normal" }
        : yanked(text, false, "normal")
}
