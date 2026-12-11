/** Keycast overlay: a compact HUD that echoes the keys pressed in Vim modes.
 *
 * The overlay lives in the top frame, like the mode badge. An editor in a
 * child frame publishes its keys and field rectangle here so the HUD can be
 * drawn over the iframe; if the frame cannot be located (nested, hidden or
 * detached), it falls back to the configured badge corner.
 *
 * It is deliberately read-only: `pointer-events: none`, `aria-hidden`, and no
 * effect on the parser or the keymaps. It only appears outside insert mode.
 */

import { Mode, state } from "./state"
import { settings } from "./settings"
import { BADGE_COLOURS, BADGE_LABELS } from "./theme"
import { IS_TOP } from "./frame"

const TOP = IS_TOP
const ELEMENT_ID = "vimceratops-keycast"
const STYLE_ID = "vimceratops-keycast-style"
const MAX_KEYS = 8
const FADE_MS = 1600
const ACTION_GRACE_MS = 500
const EXTERNAL_TTL = 2500

interface Rect {
    left: number
    top: number
    right: number
    bottom: number
    width: number
    height: number
}

interface KeycastState {
    keys: string[]
    action: string
    mode: Mode
    at: number
    rect: Rect | null
    frame: HTMLIFrameElement | null
}

const NAMED_KEY_LABELS: Record<string, string> = {
    Escape: "Esc",
    Enter: "↵",
    Backspace: "⌫",
    Delete: "Del",
    Tab: "Tab",
    ArrowLeft: "←",
    ArrowRight: "→",
    ArrowUp: "↑",
    ArrowDown: "↓",
    PageUp: "PgUp",
    PageDown: "PgDn",
    Home: "Home",
    End: "End",
}

/** Keycaps are allowed to be compact but must remain readable in a screencast:
 * modifiers keep their names, while named keys use common symbols. */
export function displayToken(token: string): string {
    if (!token) return ""
    const chord = /^<([A-Za-z])-(.+)>$/.exec(token)
    if (chord) {
        const modifier =
            { C: "Ctrl", S: "Shift", A: "Alt", M: "Meta" }[
                chord[1].toUpperCase()
            ] ?? chord[1]
        return `${modifier}-${displayToken(chord[2])}`
    }
    if (token === " ") return "␣"
    return NAMED_KEY_LABELS[token] ?? token
}

const MOTION_LABELS: Record<string, string> = {
    line_start: "to line start",
    line_first_nonblank: "to first non-blank",
    line_end: "to line end",
    word_end: "to word end",
    big_word_end: "to WORD end",
    backward_word_end: "to previous word end",
    backward_big_word_end: "to previous WORD end",
    matching_bracket: "to matching bracket",
    previous_paragraph: "to previous paragraph",
    next_paragraph: "to next paragraph",
    document_start: "to document start",
    document_end: "to document end",
    half_page_up: "half page up",
    half_page_down: "half page down",
    line: "line",
    w: "next word",
    b: "previous word",
    big_word: "next WORD",
    backward_big_word: "previous WORD",
    inside_word: "inside word",
    around_word: "around word",
    inside_big_word: "inside WORD",
    around_big_word: "around WORD",
    inside_quotes: "inside quotes",
    around_quotes: "around quotes",
    inside_single_quotes: "inside single quotes",
    around_single_quotes: "around single quotes",
    inside_backticks: "inside backticks",
    around_backticks: "around backticks",
    inside_parens: "inside parentheses",
    around_parens: "around parentheses",
    inside_brackets: "inside brackets",
    around_brackets: "around brackets",
    inside_paragraph: "inside paragraph",
    around_paragraph: "around paragraph",
}

const COMMAND_LABELS: Record<string, string> = {
    next_line: "next line",
    previous_line: "previous line",
    forward_char: "right",
    backward_char: "left",
    forward_word: "next word",
    backward_word: "previous word",
    search_next: "next match",
    search_previous: "previous match",
    search_word_forward: "search word",
    search_word_backward: "search word back",
    delete_under_caret: "delete character",
    delete_to_line_end: "delete to line end",
    delete_line: "delete line",
    change_line: "change line",
    open_below: "open line below",
    open_above: "open line above",
    put_after: "paste after",
    put_before: "paste before",
    yank_to_line_end: "yank to line end",
    undo: "undo",
    redo: "redo",
    indent: "indent",
    outdent: "outdent",
    visual_delete: "delete selection",
    visual_change: "change selection",
    visual_yank: "yank selection",
    visual_put: "paste over selection",
    visual_deselect: "leave visual",
    visual_swap_ends: "swap selection ends",
    visual_line_start: "visual line",
    visual_line_delete: "delete lines",
    visual_line_change: "change lines",
    visual_line_yank: "yank lines",
    visual_line_put: "paste over lines",
    visual_line_indent: "indent lines",
    visual_line_outdent: "outdent lines",
    visual_line_to_char: "character selection",
    visual_indent: "indent selection",
    visual_outdent: "outdent selection",
    visual_forward_char: "select right",
    visual_backward_char: "select left",
    visual_next_line: "select next line",
    visual_previous_line: "select previous line",
    visual_forward_word: "select next word",
    visual_backward_word: "select previous word",
}

function humanWords(value: string): string {
    return value.replace(/_/g, " ").trim()
}

function motionLabel(name: string): string {
    return MOTION_LABELS[name] ?? humanWords(name)
}

/** Turn a keymap command into a short human-readable action, or "" when the
 * command should not interrupt the key sequence (mode switches, operator
 * prefixes and one-character captures). */
export function describeCommand(
    command: string,
    keys: string[] = [],
): string {
    let value = (command || "").trim()
    if (!value) return ""

    if (value.startsWith("composite ")) {
        let label = ""
        for (const part of value.slice("composite ".length).split(";")) {
            const next = describeCommand(part.trim(), keys)
            if (next) label = next
        }
        return label
    }
    if (value.startsWith("mode ")) return ""
    if (value.startsWith("prompt_search "))
        return `search ${value.slice("prompt_search ".length).trim()}`
    if (value.startsWith("tridactyl.runbinding")) return "Tridactyl binding"
    if (value.startsWith("vim.operator_start ")) return ""

    if (value.startsWith("vim.operator_apply ")) {
        const motion = value.slice("vim.operator_apply ".length).trim()
        const operator = keys.find(key => key === "d" || key === "c" || key === "y")
        const verb =
            operator === "d"
                ? "delete"
                : operator === "c"
                  ? "change"
                  : operator === "y"
                    ? "yank"
                    : "apply to"
        return `${verb} ${motionLabel(motion)}`.trim()
    }

    if (!value.startsWith("vim.")) return value
    const withoutPrefix = value.slice("vim.".length)
    const name = withoutPrefix.split(/\s+/)[0]
    const argument = withoutPrefix.slice(name.length).trim()

    if (
        name === "find" ||
        name === "till" ||
        name === "find_backward" ||
        name === "till_backward" ||
        name === "replace" ||
        name === "char_apply" ||
        name === "char_cancel" ||
        name === "operator_cancel"
    )
        return ""
    if (name === "motion") return motionLabel(argument)
    if (name === "visual_motion") return `select ${motionLabel(argument)}`
    if (name === "search") return "search"
    if (name === "search_backward") return "search backward"
    if (COMMAND_LABELS[name] !== undefined) return COMMAND_LABELS[name]
    if (name.startsWith("visual_")) {
        const key = name.slice("visual_".length)
        if (MOTION_LABELS[key]) return `select ${motionLabel(key)}`
    }
    return humanWords(name)
}

let element: HTMLDivElement | null = null
let keysElement: HTMLSpanElement | null = null
let actionElement: HTMLSpanElement | null = null
let keys: string[] = []
let action = ""
let actionAt = 0
/** The mode in which the current sequence started. An action that finishes by
 * entering insert (C, o, ciw, …) keeps the HUD colour of that starting mode. */
let sequenceMode: Mode = "normal"
let localActive = false
let focused = true
let external: KeycastState | null = null
let externalTimer: ReturnType<typeof setTimeout> | undefined
let fadeTimer: ReturnType<typeof setTimeout> | undefined
let moveFrame = 0

function clearLocal(): void {
    keys = []
    action = ""
    clearTimeout(fadeTimer)
}

function scheduleFade(): void {
    clearTimeout(fadeTimer)
    fadeTimer = setTimeout(() => {
        keys = []
        action = ""
        render()
    }, FADE_MS)
}

/** Called by content.ts when an editor starts or stops owning the keyboard. */
export function setActive(value: boolean): void {
    localActive = value
    if (!value) clearLocal()
    render()
}

/** Append one canonical key token. Called only outside insert mode. */
export function record(token: string): void {
    if (!settings.keycastEnabled || state.mode === "insert" || !token) return
    // A previous command's action ends its sequence unless the next key was
    // typed immediately, so fast macros such as ddp stay together.
    if (action && Date.now() - actionAt > ACTION_GRACE_MS) keys = []
    action = ""
    if (!keys.length) sequenceMode = state.mode
    keys.push(token)
    if (keys.length > MAX_KEYS) keys = keys.slice(keys.length - MAX_KEYS)
    scheduleFade()
    render()
}

/** Attach the resolved action label to the current key sequence. */
export function setAction(command: string): void {
    if (!settings.keycastEnabled || state.mode === "insert") return
    const label = describeCommand(command, keys)
    if (!label) {
        render()
        return
    }
    if (!keys.length) sequenceMode = state.mode
    action = label
    actionAt = Date.now()
    scheduleFade()
    render()
}

function isMode(value: unknown): value is Mode {
    return typeof value === "string" && value in BADGE_LABELS
}

/** An action that finished by entering insert (C, o, ciw, …) keeps its HUD
 * visible for the normal decay time instead of vanishing with insert mode. */
function lingering(): boolean {
    return state.mode === "insert" && !!action && Date.now() - actionAt < FADE_MS
}

function displayMode(): Mode {
    return state.mode === "insert" ? sequenceMode : state.mode
}

function sanitizeKeys(value: unknown): string[] {
    if (!Array.isArray(value)) return []
    return value
        .filter(
            (key): key is string =>
                typeof key === "string" && !!key && key.length <= 16,
        )
        .slice(-MAX_KEYS)
}

function sanitizeRect(value: unknown): Rect | null {
    if (!value || typeof value !== "object") return null
    const candidate = value as Record<string, unknown>
    const numbers = ["left", "top", "right", "bottom"].map(name =>
        Number(candidate[name]),
    )
    if (numbers.some(number => !Number.isFinite(number))) return null
    const [left, top, right, bottom] = numbers
    if (right <= left || bottom <= top) return null
    return {
        left,
        top,
        right,
        bottom,
        width: right - left,
        height: bottom - top,
    }
}

function editorRect(): Rect | null {
    const editor = state.editor
    if (!editor || !editor.isConnected) return null
    const rect = editor.getBoundingClientRect()
    if (rect.width <= 0 || rect.height <= 0) return null
    return {
        left: rect.left,
        top: rect.top,
        right: rect.right,
        bottom: rect.bottom,
        width: rect.width,
        height: rect.height,
    }
}

function frameForSource(
    source: MessageEventSource | null,
): HTMLIFrameElement | null {
    if (!source) return null
    for (const frame of document.querySelectorAll<HTMLIFrameElement>(
        "iframe, frame",
    )) {
        try {
            if (frame.contentWindow === source) return frame
        } catch (_) {
            // A frame with a blocked window cannot own the editor.
        }
    }
    return null
}

function externalRect(source: KeycastState): Rect | null {
    if (!source.rect || !source.frame) return null
    const frameRect = source.frame.getBoundingClientRect()
    if (frameRect.width <= 0 || frameRect.height <= 0) return null
    const left =
        frameRect.left + source.frame.clientLeft + source.rect.left
    const top = frameRect.top + source.frame.clientTop + source.rect.top
    const right = Math.min(
        frameRect.left + source.frame.clientLeft + source.rect.right,
        frameRect.right,
    )
    const bottom = Math.min(
        frameRect.top + source.frame.clientTop + source.rect.bottom,
        frameRect.bottom,
    )
    if (right <= left || bottom <= top) return null
    return {
        left,
        top,
        right,
        bottom,
        width: right - left,
        height: bottom - top,
    }
}

function clipToViewport(rect: Rect): Rect | null {
    const left = Math.max(0, rect.left)
    const top = Math.max(0, rect.top)
    const right = Math.min(window.innerWidth, rect.right)
    const bottom = Math.min(window.innerHeight, rect.bottom)
    if (right <= left || bottom <= top) return null
    return {
        left,
        top,
        right,
        bottom,
        width: right - left,
        height: bottom - top,
    }
}

function ensureElement(): HTMLDivElement | null {
    if (element?.isConnected) return element
    if (!document.documentElement) return null
    const style = document.createElement("style")
    style.id = STYLE_ID
    style.textContent = `
        #${ELEMENT_ID} {
            position: fixed;
            z-index: 2147483646;
            display: none;
            align-items: center;
            gap: 6px;
            max-width: min(420px, calc(100vw - 12px));
            padding: 5px 7px;
            border: 1px solid rgba(255, 255, 255, .14);
            border-bottom: 2px solid var(--vimceratops-keycast-accent, #fff);
            border-radius: 6px;
            background: var(--vimceratops-keycast-bg, rgba(18, 18, 22, .86));
            color: #f5f5f7;
            font: 600 11px/1.4 ui-monospace, monospace;
            letter-spacing: .03em;
            box-shadow: 0 3px 12px rgba(0, 0, 0, .35);
            pointer-events: none;
            user-select: none;
            opacity: 0;
            transform: translateY(2px);
            transition: opacity .12s ease, transform .12s ease;
        }
        #${ELEMENT_ID}[data-visible="1"] { opacity: 1; transform: none; }
        #${ELEMENT_ID} .vimceratops-keycast-keys {
            display: flex;
            flex-wrap: wrap;
            gap: 4px;
            min-width: 0;
        }
        #${ELEMENT_ID} .vimceratops-keycast-key {
            display: inline-flex;
            align-items: center;
            justify-content: center;
            min-width: 16px;
            padding: 1px 5px;
            border: 1px solid rgba(255, 255, 255, .18);
            border-radius: 3px;
            background: rgba(255, 255, 255, .1);
        }
        #${ELEMENT_ID} .vimceratops-keycast-action {
            max-width: 220px;
            padding-left: 6px;
            border-left: 1px solid rgba(255, 255, 255, .16);
            color: #c7c7cf;
            white-space: nowrap;
            overflow: hidden;
            text-overflow: ellipsis;
        }
        @media (prefers-reduced-motion: reduce) {
            #${ELEMENT_ID} { transition: none; transform: none; }
        }
    `
    document.documentElement.appendChild(style)

    element = document.createElement("div")
    element.id = ELEMENT_ID
    element.className = "vimceratops-keycast"
    element.setAttribute("aria-hidden", "true")
    keysElement = document.createElement("span")
    keysElement.className = "vimceratops-keycast-keys"
    actionElement = document.createElement("span")
    actionElement.className = "vimceratops-keycast-action"
    element.append(keysElement, actionElement)
    document.documentElement.appendChild(element)
    return element
}

function fallbackPosition(target: HTMLElement): void {
    target.style.maxWidth = "min(420px, calc(100vw - 12px))"
    target.style.left = "auto"
    target.style.right = "auto"
    target.style.top = "auto"
    target.style.bottom = "auto"
    const position = settings.badgePosition
    const inset = 2
    if (position.includes("left")) target.style.left = `${inset}px`
    else target.style.right = `${inset}px`

    const badge = document.getElementById("vimceratops-mode")
    const badgeRect =
        badge && badge.style.display !== "none"
            ? badge.getBoundingClientRect()
            : null
    const gap = 8
    if (position.includes("top")) {
        const top = badgeRect && badgeRect.height ? badgeRect.bottom + gap : 30
        target.style.top = `${Math.round(top)}px`
    } else {
        const bottom =
            badgeRect && badgeRect.height
                ? window.innerHeight - badgeRect.top + gap
                : 30
        target.style.bottom = `${Math.round(bottom)}px`
    }
}

function position(target: HTMLElement, source: KeycastState): void {
    const raw = source.frame ? externalRect(source) : source.rect
    const rect = raw ? clipToViewport(raw) : null
    if (!rect || rect.width < 140 || rect.height < 20) {
        fallbackPosition(target)
        return
    }

    target.style.maxWidth = `${Math.round(Math.min(420, Math.max(140, rect.width - 8)))}px`
    const width = target.offsetWidth
    const height = target.offsetHeight
    const margin = 6
    let left = rect.right - width - margin
    let top = rect.top + margin

    // Single-line inputs are too short to hold the HUD without covering the
    // value; place it just above the field instead.
    const shortField = rect.height < height + margin * 2 + 2
    if (shortField) top = rect.top - height - 4

    const minLeft = rect.left + 4
    const maxLeft = rect.right - width - 4
    left = maxLeft >= minLeft ? Math.min(Math.max(left, minLeft), maxLeft) : minLeft
    if (!shortField) {
        const maxTop = rect.bottom - height - 4
        if (top > maxTop) top = maxTop
    }
    top = Math.max(4, Math.min(top, window.innerHeight - height - 4))

    target.style.left = `${Math.round(left)}px`
    target.style.top = `${Math.round(top)}px`
    target.style.right = "auto"
    target.style.bottom = "auto"
}

function show(source: KeycastState): void {
    const target = ensureElement()
    if (!target || !keysElement || !actionElement) return

    keysElement.replaceChildren()
    for (const token of source.keys) {
        const key = document.createElement("span")
        key.className = "vimceratops-keycast-key"
        key.textContent = displayToken(token)
        keysElement.append(key)
    }
    actionElement.textContent = source.action
    actionElement.hidden = !source.action

    const colour =
        settings.badgeColours[source.mode] ?? BADGE_COLOURS[source.mode]
    target.dataset.mode = source.mode
    target.style.setProperty("--vimceratops-keycast-accent", colour)
    target.style.display = "flex"
    position(target, source)
    target.dataset.visible = "1"
}

function hide(): void {
    if (!element) return
    element.dataset.visible = "0"
    element.style.display = "none"
}

function publish(): void {
    if (TOP) return
    const visible =
        settings.keycastEnabled &&
        localActive &&
        focused &&
        keys.length > 0 &&
        (state.mode !== "insert" || lingering())
    const rect = visible ? editorRect() : null
    try {
        window.top?.postMessage(
            {
                __vimceratops: "keycast",
                active: visible,
                mode: visible ? displayMode() : state.mode,
                keys: visible ? keys.slice() : [],
                action: visible ? action : "",
                rect: rect
                    ? {
                          left: rect.left,
                          top: rect.top,
                          right: rect.right,
                          bottom: rect.bottom,
                      }
                    : null,
            },
            "*",
        )
    } catch (_) {
        // A detached frame has no top to publish to.
    }
}

export function render(): void {
    if (!settings.keycastEnabled) {
        external = null
        if (!TOP) {
            publish()
            return
        }
        hide()
        return
    }

    // Returning to insert mode ends the sequence, except for the final action
    // that entered insert; that one decays normally.
    if (state.mode === "insert" && localActive && !lingering()) {
        keys = []
        action = ""
    }
    if (!TOP) {
        publish()
        return
    }

    const fresh = !!external && Date.now() - external.at < EXTERNAL_TTL
    let source: KeycastState | null = null
    if (localActive && focused) {
        if ((state.mode !== "insert" || lingering()) && keys.length)
            source = {
                keys,
                action,
                mode: displayMode(),
                at: Date.now(),
                rect: editorRect(),
                frame: null,
            }
    } else if (fresh && external && external.keys.length) {
        source = external
    }
    if (!source) {
        hide()
        return
    }
    show(source)
}

function onViewportChange(): void {
    if (!settings.keycastEnabled) return
    if (moveFrame) return
    const schedule =
        typeof requestAnimationFrame === "function"
            ? requestAnimationFrame
            : (callback: FrameRequestCallback) => setTimeout(() => callback(0), 16)
    moveFrame = schedule(() => {
        moveFrame = 0
        if (!settings.keycastEnabled) return
        if (!TOP) {
            publish()
            return
        }
        render()
    }) as unknown as number
}

window.addEventListener("scroll", onViewportChange, true)
window.addEventListener("resize", onViewportChange)
window.visualViewport?.addEventListener("scroll", onViewportChange)
window.visualViewport?.addEventListener("resize", onViewportChange)
window.addEventListener("blur", () => {
    focused = false
    render()
})
window.addEventListener("focus", () => {
    focused = true
    render()
})

if (TOP) {
    window.addEventListener("message", event => {
        const data = event.data
        if (!data || data.__vimceratops !== "keycast") return
        if (!settings.keycastEnabled) return
        if (!data.active) {
            external = null
            hide()
            return
        }
        if (!isMode(data.mode) || data.mode === "insert") {
            external = null
            hide()
            return
        }
        const received = sanitizeKeys(data.keys)
        if (!received.length) {
            external = null
            hide()
            return
        }
        external = {
            keys: received,
            action:
                typeof data.action === "string"
                    ? data.action.slice(0, 120)
                    : "",
            mode: data.mode,
            at: Date.now(),
            rect: sanitizeRect(data.rect),
            frame: frameForSource(event.source),
        }
        render()
        clearTimeout(externalTimer)
        externalTimer = setTimeout(() => {
            external = null
            hide()
        }, EXTERNAL_TTL)
    })
}
