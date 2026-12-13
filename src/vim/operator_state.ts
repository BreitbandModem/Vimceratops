/** The single pending d/c/y operator. Kept apart from the adapter command
 * layer so mode transitions can clear it without importing the commands. */

import { state } from "../state"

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
