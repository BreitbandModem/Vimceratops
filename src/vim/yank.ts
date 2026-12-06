/** Yank helpers for the opt-in Vim editor layer. Re-exported by
 * `editor.ts`. */

import { applyToElem, isTextInput } from "../editor_utils"
import { lineBounds } from "./text"
import { blockCaret, caretLine } from "./dom"

/** Copy the logical line containing the caret, including its newline. */
export function yankWholeLine(e: HTMLElement): string | null {
    if (e.isContentEditable) {
        const line = caretLine(e)
        return line ? line.text + "\n" : null
    }
    return applyToElem(e, input => {
        if (!isTextInput(input)) return null
        if (input.selectionStart === null) return null
        const start = input.value.lastIndexOf("\n", input.selectionStart - 1) + 1
        const newline = input.value.indexOf("\n", start)
        return input.value.slice(start, newline < 0 ? input.value.length : newline) + "\n"
    })
}

/** Copy from the caret to the logical line end, without its newline. */
export function yank_to_line_end(e: HTMLElement): string | null {
    if (!e) return null
    if (e.isContentEditable) {
        const model = blockCaret(e)
        if (!model) return null
        const [, lineEnd] = lineBounds(model.text, model.textOffset)
        return model.text.slice(model.textOffset, lineEnd) || null
    }
    return applyToElem(e, input => {
        if (!isTextInput(input)) return null
        if (input.selectionStart === null) return null
        const newline = input.value.indexOf("\n", input.selectionStart)
        return input.value.slice(input.selectionStart, newline < 0 ? input.value.length : newline) || null
    })
}
