/** Mode badge and cross-frame status.
 *
 * The badge lives in the top frame. When the active editor is inside a
 * frame (Google Docs' hidden accessibility iframe, an editor iframe), that
 * frame publishes its state to the top frame, which renders the label. This
 * is why the label now appears on Docs even though the editing frame itself
 * is invisible.
 */

import { Mode, state } from "./state"

const LABELS: Record<Mode, string> = {
    insert: "INSERT",
    normal: "NORMAL",
    visual: "VISUAL",
    visualline: "VISUAL LINE",
    operator: "OPERATOR",
    char: "CHAR",
}

const COLOURS: Record<Mode, string> = {
    insert: "#40a02b",
    normal: "#1e66f5",
    visual: "#8839ef",
    visualline: "#8839ef",
    operator: "#df8e1d",
    char: "#df8e1d",
}

const TEXT_COLOURS: Record<Mode, string> = {
    insert: "#ffffff",
    normal: "#ffffff",
    visual: "#ffffff",
    visualline: "#ffffff",
    operator: "#111111",
    char: "#111111",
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
        "right:12px",
        "bottom:12px",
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
    return badge
}

/** Publish the mode the theme colours the focused editor ring with, or
 * clear it when no editor in this frame owns the focus. The value is the
 * guest's own mode name, matching the badge's data-mode. */
function syncFieldMode(mode: Mode | null): void {
    const root = document.documentElement
    if (!root) return
    if (mode) root.dataset.vimceratopsFieldMode = mode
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
    const element = ensureBadge()
    if (!element) return
    element.textContent = `VIM ${LABELS[mode]}${suffix ? ` · ${suffix}` : ""}`
    element.dataset.mode = mode
    element.style.background = COLOURS[mode]
    element.style.color = TEXT_COLOURS[mode]
    element.style.display = "block"
    syncFieldMode(mode)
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
    ensureBadge()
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
