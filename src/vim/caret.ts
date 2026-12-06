/** Caret helpers for the Vim editor layer: the selection's active end
 * and its two ends in anchor order. */

/** The caret position of an input or textarea: its selection's active
 * end, whichever direction the selection was made in. */
export function inputCaret(input: HTMLInputElement | HTMLTextAreaElement): number {
    return input.selectionDirection === "backward"
        ? input.selectionStart
        : input.selectionEnd
}

/** The two ends of an input or textarea selection, anchor first. */
export function inputSelectionEnds(
    input: HTMLInputElement | HTMLTextAreaElement,
): { anchor: number; focus: number } {
    return input.selectionDirection === "backward"
        ? { anchor: input.selectionEnd, focus: input.selectionStart }
        : { anchor: input.selectionStart, focus: input.selectionEnd }
}
