/** The key-only mirror selection extension shared by visual motions,
 * objects and words. Ace owns the real selection behind its textarea;
 * Shift+Arrow moves it, while setting the textarea selection directly does
 * not. */
import { inputSelectionEnds } from "../caret"
import { dispatchSyntheticKey } from "../dom/keys"
import { lineBounds } from "../text"

/** Extend a key-only mirror input's selection by one arrow per character.
 * Ace owns the real selection behind its textarea; Shift+Arrow moves it,
 * while setting the textarea selection directly does not. Off the mirrored
 * line, return false so the caller can keep its fallback. */
export function moveMirrorSelectionTo(
    e: HTMLElement,
    input: HTMLInputElement | HTMLTextAreaElement,
    target: number,
): boolean {
    const { focus } = inputSelectionEnds(input)
    if (target === focus) return false
    const [lineStart, lineEnd] = lineBounds(input.value, focus)
    if (target < lineStart || target > lineEnd) return false
    const key = target > focus ? "ArrowRight" : "ArrowLeft"
    for (let steps = Math.abs(target - focus); steps > 0; steps--)
        dispatchSyntheticKey(e, { key, shiftKey: true })
    return true
}

