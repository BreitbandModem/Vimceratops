/**
 * The native-key lane: the one place a command asks "is this a key-only
 * mirror, and if so run the mirror operation".
 *
 * Key-only targets (Docs' accessibility mirror) have no surface: their
 * visible DOM is a window around the page's real caret, so only native keys
 * reach the document. Commands still own the operation's semantics; this
 * helper owns the decision, the `applyToElem` retyping and the explicit
 * handled/unhandled result. `keyOnlyInput` returns `handled: false` for a
 * normal editor, so the command falls through to its surface path unchanged.
 *
 * This is WS2b of `docs/IMPLEMENTATION_PLAN.md`: the branch condition and the
 * input plumbing are centralized here, while the operations stay next to the
 * command they belong to.
 */
import { applyToElem } from "../editor_utils"
import { sessionFor } from "./editor_session"

export interface NativeHandled<T> {
    handled: true
    value: T
}

export interface NativeUnhandled {
    handled: false
}

export type NativeResult<T> = NativeHandled<T> | NativeUnhandled

/** Run `fallback` if `element` is a key-only target without a surface.
 * A normal field or a model-backed target returns `handled: false` so the
 * caller keeps its surface path. */
export function keyOnlyInput<T>(
    element: HTMLElement,
    fallback: (input: HTMLInputElement | HTMLTextAreaElement) => T,
): NativeResult<T> {
    const session = sessionFor(element)
    if (!session.keyOnly || session.surface) return { handled: false }
    return {
        handled: true,
        value: applyToElem(element, fallback),
    }
}
