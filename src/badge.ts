/** Small behaviour helpers for the mode badge.
 *
 * The badge is click-through except for its own rectangle. Hover-to-hide uses
 * mouse events on the badge itself rather than a page-wide mousemove listener,
 * so it also works when the badge overlays an iframe (e.g. Google Docs).
 */

const installed = new WeakSet<HTMLElement>()

export function installHoverHide(badge: HTMLElement): void {
    if (installed.has(badge)) return
    installed.add(badge)
    badge.addEventListener("mouseenter", () => {
        badge.style.setProperty("opacity", "0", "important")
    })
    badge.addEventListener("mouseleave", () => {
        badge.style.removeProperty("opacity")
    })
}

/** Re-apply the hover state after the badge is shown or repainted. */
export function refreshHover(badge: HTMLElement): void {
    if (badge.matches(":hover"))
        badge.style.setProperty("opacity", "0", "important")
    else badge.style.removeProperty("opacity")
}
