/** Mode badge and cross-frame status.
 *
 * The badge lives in the top frame. When the active editor is inside a
 * frame (Google Docs' hidden accessibility iframe, an editor iframe), that
 * frame publishes its state to the top frame, which renders the label. This
 * is why the label now appears on Docs even though the editing frame itself
 * is invisible.
 */

import { Mode, state } from "./state"
import { settings } from "./settings"
import { BADGE_COLOURS, textColourFor } from "./theme"

const LABELS: Record<Mode, string> = {
    insert: "INSERT",
    normal: "NORMAL",
    visual: "VISUAL",
    visualline: "VISUAL LINE",
    operator: "OPERATOR",
    char: "CHAR",
}

const TOP = window.top === window
const EXTERNAL_TTL = 2500
const HEARTBEAT_MS = 1000

let badge: HTMLDivElement | null = null
let active = false
/** Whether this frame's document currently owns keyboard focus. A child
 * frame that lost focus to the page must stop advertising its last mode:
 * the top frame otherwise keeps the badge alive from its heartbeat. */
let focused = true
let external: { mode: Mode; suffix: string; at: number } | null = null
let heartbeat: ReturnType<typeof setInterval> | undefined

function isMode(value: unknown): value is Mode {
    return typeof value === "string" && value in LABELS
}

function ensureBadge(): HTMLDivElement | null {
    if (badge?.isConnected) return badge
    if (!document.documentElement) return null
    badge = document.createElement("div")
    badge.id = "vimceratops-mode"
    badge.style.cssText = [
        "position:fixed",
        "z-index:2147483647",
        "font:600 11px/1.4 ui-monospace,monospace",
        "letter-spacing:.06em",
        "padding:5px 9px",
        "border-radius:4px",
        "background:#333",
        "color:#fff",
        "pointer-events:none",
        "box-shadow:0 1px 4px rgba(0,0,0,.4)",
        "white-space:nowrap",
    ].join(";")
    document.documentElement.appendChild(badge)
    positionBadge(badge)
    return badge
}

/** Place the badge in the configured corner. All four offsets are cleared
 * first so changing the setting at runtime does not leave a stale edge. */
function positionBadge(element: HTMLDivElement): void {
    element.style.left = ""
    element.style.right = ""
    element.style.top = ""
    element.style.bottom = ""
    const position = settings.badgePosition
    if (position.includes("left")) element.style.left = "12px"
    else element.style.right = "12px"
    if (position.includes("top")) element.style.top = "12px"
    else element.style.bottom = "12px"
}


/** Publish the active mode as a styling hook for user CSS, or clear it when
 * no editor in this frame owns the focus. The value is the guest's own mode
 * name, matching the badge's data-mode. */
function syncFieldMode(mode: Mode | null): void {
    const root = document.documentElement
    if (!root) return
    if (mode && settings.fieldModeAttribute)
        root.dataset.vimceratopsFieldMode = mode
    else delete root.dataset.vimceratopsFieldMode
}

function publish(): void {
    if (TOP) return
    try {
        window.top?.postMessage(
            {
                __vimceratops: "status",
                active: active && focused,
                mode: state.mode,
                suffix: state.suffix,
            },
            "*",
        )
    } catch (_) {
        // A missing top (detached frame) has nothing to publish to.
    }
}

function paint(mode: Mode, suffix: string): void {
    // The badge and the theme attribute are independent: hiding the badge
    // must not stop a user theme from drawing the focus ring.
    syncFieldMode(mode)
    if (!settings.badgeEnabled) {
        if (badge) badge.style.display = "none"
        return
    }
    const element = ensureBadge()
    if (!element) return
    const detail = settings.badgeShowSuffix && suffix ? ` · ${suffix}` : ""
    element.textContent = `VIM ${LABELS[mode]}${detail}`
    element.dataset.mode = mode
    const background = settings.badgeColours[mode] ?? BADGE_COLOURS[mode]
    element.style.background = background
    element.style.color = textColourFor(background)
    element.style.display = "block"
    positionBadge(element)
}

function hide(): void {
    if (badge) badge.style.display = "none"
    syncFieldMode(null)
}

export function setActive(value: boolean): void {
    active = value
    if (!TOP) {
        clearInterval(heartbeat)
        heartbeat = undefined
        publish()
        if (value) heartbeat = setInterval(publish, HEARTBEAT_MS)
    }
    render()
}

export function render(): void {
    if (!TOP) {
        // The child frame has no visible badge of its own, but it owns the
        // ring for any editor it hosts: publish that locally, then mirror
        // the state to the top frame for the badge.
        syncFieldMode(active && focused ? state.mode : null)
        publish()
        return
    }
    if (settings.badgeEnabled) ensureBadge()
    const fresh = external && Date.now() - external.at < EXTERNAL_TTL
    const useExternal = !!fresh && (!active || !focused)
    if (useExternal && external) {
        paint(external.mode, external.suffix)
        return
    }
    if (active && focused) {
        paint(state.mode, state.suffix)
        return
    }
    hide()
}

if (TOP) {
    window.addEventListener("message", event => {
        const data = event.data
        if (!data || data.__vimceratops !== "status") return
        if (data.active && isMode(data.mode)) {
            external = {
                mode: data.mode,
                suffix: typeof data.suffix === "string" ? data.suffix : "",
                at: Date.now(),
            }
        } else {
            external = null
        }
        render()
    })
    setInterval(() => {
        if (external && Date.now() - external.at >= EXTERNAL_TTL) {
            external = null
            render()
        }
    }, HEARTBEAT_MS)
}

window.addEventListener("focus", () => {
    focused = true
    render()
})
window.addEventListener("blur", () => {
    // Do not deactivate: the editor keeps its mode while the tab or another
    // frame has focus. Just stop advertising it to the top frame.
    focused = false
    render()
})
