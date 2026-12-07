/** Mode badge and cross-frame status.
 *
 * The badge lives in the top frame. When the active editor is inside a
 * frame (Google Docs' hidden accessibility iframe, an editor iframe), that
 * frame publishes its state to the top frame, which renders the label. This
 * is why the label now appears on Docs even though the editing frame itself
 * is invisible.
 *
 * The options page embeds the real content script in `playground.html`; the
 * frame flags make that iframe behave as a top-level page for the badge.
 */

import { Mode, state } from "./state"
import { settings } from "./settings"
import { BADGE_COLOURS, textColourFor } from "./theme"
import { IS_TOP } from "./frame"
import { installHoverHide, refreshHover } from "./badge"

const LABELS: Record<Mode, string> = {
    insert: "INSERT",
    normal: "NORMAL",
    visual: "VISUAL",
    visualline: "VISUAL LINE",
    operator: "OPERATOR",
    char: "CHAR",
}

const TOP = IS_TOP
const EXTERNAL_TTL = 2500
const HEARTBEAT_MS = 1000

let badge: HTMLDivElement | null = null
let badgePrefix: HTMLSpanElement | null = null
let badgeLabel: HTMLSpanElement | null = null
let badgeSuffix: HTMLSpanElement | null = null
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
    badge.className = "vimceratops-badge"
    badge.style.cssText = [
        "position:fixed",
        "z-index:2147483647",
        "font:600 11px ui-monospace,monospace",
        "line-height:var(--vimceratops-badge-line-height,normal)",
        "letter-spacing:.06em",
        "padding:5px 9px",
        "border-radius:4px",
        "background:#333",
        "color:#fff",
        // The badge needs to see mouseenter to hide on hover. It only covers
        // its own rectangle, and the caller still draws it above the page.
        "pointer-events:auto",
        "box-shadow:0 1px 4px rgba(0,0,0,.4)",
        "white-space:nowrap",
        "transition:opacity .12s ease",
    ].join(";")

    badgePrefix = document.createElement("span")
    badgePrefix.className = "vimceratops-badge-prefix"
    badgePrefix.textContent = "VIM "
    badgeLabel = document.createElement("span")
    badgeLabel.className = "vimceratops-badge-label"
    badgeSuffix = document.createElement("span")
    badgeSuffix.className = "vimceratops-badge-suffix"
    badge.append(badgePrefix, badgeLabel, badgeSuffix)

    installHoverHide(badge)
    document.documentElement.appendChild(badge)
    positionBadge(badge)
    return badge
}

/** Place the badge in the configured corner. The gap to the viewport edge is
 * `--vimceratops-badge-inset` (default 2px, matching Tridactyl's status
 * indicator). All four offsets are cleared first so changing the setting at
 * runtime does not leave a stale edge. */
function positionBadge(element: HTMLDivElement): void {
    element.style.left = ""
    element.style.right = ""
    element.style.top = ""
    element.style.bottom = ""
    const inset = "var(--vimceratops-badge-inset, 2px)"
    const position = settings.badgePosition
    if (position.includes("left")) element.style.left = inset
    else element.style.right = inset
    if (position.includes("top")) element.style.top = inset
    else element.style.bottom = inset
}

/** Publish the active mode as a styling hook for user CSS and the built-in
 * ring, or clear it when no editor in this frame owns the focus. The value is
 * the guest's own mode name, matching the badge's data-mode. The colour
 * variable lets ring rules reuse the configured badge palette. */
function syncFieldMode(mode: Mode | null): void {
    const root = document.documentElement
    if (!root) return
    if (mode) {
        root.dataset.vimceratopsFieldMode = mode
        root.style.setProperty(
            "--vimceratops-mode-colour",
            settings.badgeColours[mode] ?? BADGE_COLOURS[mode],
        )
    } else {
        delete root.dataset.vimceratopsFieldMode
        root.style.removeProperty("--vimceratops-mode-colour")
    }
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

function hideBadge(): void {
    if (!badge) return
    // Keep the master switch above custom CSS: a stylesheet cannot bring the
    // badge back with `display: block !important` while the setting is off.
    badge.style.setProperty("display", "none", "important")
    badge.style.removeProperty("opacity")
}

function paint(mode: Mode, suffix: string): void {
    // The badge and the theme attribute are independent: hiding the badge
    // must not stop a user theme from drawing the focus ring.
    syncFieldMode(mode)
    if (!settings.badgeEnabled) {
        hideBadge()
        return
    }
    const element = ensureBadge()
    if (!element) return
    const detail = settings.badgeShowSuffix && suffix ? ` · ${suffix}` : ""
    if (badgeLabel) badgeLabel.textContent = LABELS[mode]
    if (badgeSuffix) badgeSuffix.textContent = detail
    element.className = `vimceratops-badge vimceratops-mode-${mode}`
    element.dataset.mode = mode
    const background = settings.badgeColours[mode] ?? BADGE_COLOURS[mode]
    element.style.background = background
    element.style.color = textColourFor(background)
    element.style.removeProperty("display")
    element.style.display = "block"
    positionBadge(element)
    refreshHover(element)
}

function hide(): void {
    hideBadge()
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
