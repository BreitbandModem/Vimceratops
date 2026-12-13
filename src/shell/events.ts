/** DOM helpers shared by the shell's event listeners. */
export const UI_TARGETS =
    'button, [role="button"], a, [role="menu"], [role="menuitem"], ' +
    '[role="dialog"], [role="toolbar"], [role="listbox"], input, select, ' +
    "textarea, iframe, frame"

/** The element a composed event actually targeted (shadow-aware). */
export function eventElement(event: Event): EventTarget | null {
    const path = event.composedPath?.()
    return path && path.length ? path[0] : event.target
}

export function isBodyTarget(target: EventTarget | null): boolean {
    return target === document.body || target === document.documentElement
}

/** Page chrome that means "the user left the editor", not another editor. */
export function isUiTarget(target: EventTarget | null): boolean {
    const element = target as Element | null
    return !!element?.closest?.(UI_TARGETS)
}
