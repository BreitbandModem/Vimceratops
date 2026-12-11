/** A small in-page commandline for search prompts.
 *
 * The prompt is rendered in the top frame. When the active editor lives in
 * an iframe (Google Docs' hidden accessibility frame, an embedded editor),
 * that frame's content script asks the top frame over postMessage and
 * receives the submitted query back. This mirrors the mode-status channel
 * in ui.ts. The local path stays in use for top-frame editors.
 *
 * Trust model: like the status channel, the message is delivered inside the
 * page's window, so page scripts can observe or forge it. The impact is
 * limited to showing the prompt or answering a search query in a frame the
 * page already controls; this channel must not carry privileged data.
 */

import { IS_TOP } from "./frame"

const TOP = IS_TOP
/** How long a child waits for the top frame to acknowledge an open request
 * before falling back to a local prompt. Privileged top documents (e.g. the
 * PDF viewer) do not get a content script and cannot answer. */
const ACK_TIMEOUT_MS = 500
const ROOT_ID = "vimceratops-commandline"
const PROMPT_ID = "vimceratops-commandline-prompt"
/** Set on the frame's <html> while a prompt owns the keyboard. Both the top
 * frame and a child that is waiting for the top-frame prompt carry it, because
 * the page code that steals focus runs in the editor's frame. */
const OPEN_ATTRIBUTE = "data-vimceratops-commandline-open"

type Submit = (value: string) => void
type Cancel = () => void

let root: HTMLDivElement | null = null
let input: HTMLInputElement | null = null
let submit: Submit | null = null
let cancel: Cancel | null = null

/** Refuse page-initiated focus changes while the prompt is open.
 *
 * This mirrors Tridactyl's commandline fix: rich editors such as Jira's
 * ProseMirror call `editor.focus()` from their own transaction handlers, which
 * would otherwise pull the caret out of an open prompt. The wrapper lives in
 * the page realm so it sees the page's own calls; it is inert unless the open
 * marker is set. */
function ensureFocusGuard(): void {
    const win = window as any
    const scope = win.wrappedJSObject ?? win
    if (typeof scope.eval !== "function") return
    try {
        scope.eval(`(() => {
            const proto = HTMLElement.prototype
            const original = proto.focus
            if (!original || original.__vimceratopsFocusGuard) return
            const guarded = function (...args) {
                try {
                    const doc = this && this.ownerDocument
                        ? this.ownerDocument
                        : document
                    const open = !!doc.documentElement &&
                        doc.documentElement.hasAttribute("${OPEN_ATTRIBUTE}")
                    if (open) {
                        const commandline = doc.getElementById("${ROOT_ID}")
                        // In a child frame the prompt lives in the top
                        // document, so every page focus call is refused while
                        // this frame waits for the answer.
                        if (!commandline || !commandline.contains(this)) return
                    }
                } catch (_) {
                    // An exotic target (or a page that removed the marker)
                    // falls through to the real focus call.
                }
                return original.apply(this, args)
            }
            guarded.__vimceratopsFocusGuard = true
            proto.focus = guarded
        })()`)
    } catch (_) {
        // Page-realm eval is unavailable (non-Firefox test DOM, CSP): the
        // prompt itself and the blur fallback still work.
    }
}

function setOpen(open: boolean): void {
    const html = document.documentElement
    if (!html) return
    if (open) html.setAttribute(OPEN_ATTRIBUTE, "1")
    else html.removeAttribute(OPEN_ATTRIBUTE)
}

function ensure(): void {
    if (root?.isConnected) return
    if (!document.documentElement) return
    root = document.createElement("div")
    root.id = ROOT_ID
    root.style.cssText = [
        "position:fixed",
        "left:50%",
        "bottom:28px",
        "transform:translateX(-50%)",
        "z-index:2147483647",
        "display:none",
        "align-items:center",
        "gap:8px",
        "padding:8px 12px",
        "border-radius:6px",
        "background:#1b1b1b",
        "color:#eee",
        "box-shadow:0 4px 18px rgba(0,0,0,.45)",
        "font:600 14px/1.4 ui-monospace,monospace",
    ].join(";")

    const prompt = document.createElement("span")
    prompt.id = PROMPT_ID
    prompt.textContent = "/"

    input = document.createElement("input")
    input.type = "text"
    input.spellcheck = false
    input.autocomplete = "off"
    input.style.cssText = [
        "width:min(60ch,60vw)",
        "border:0",
        "outline:0",
        "background:transparent",
        "color:#fff",
        "font:inherit",
        "padding:0",
    ].join(";")
    input.addEventListener("keydown", event => {
        event.stopPropagation()
        if (event.key === "Enter") {
            event.preventDefault()
            const value = input?.value ?? ""
            const done = submit
            close()
            done?.(value)
        } else if (event.key === "Escape") {
            event.preventDefault()
            const dismissed = cancel
            close()
            dismissed?.()
        }
    })

    // A click or Tab outside the prompt is a deliberate focus move, not a
    // page steal. The page-realm guard only blocks focus() calls, so cancel
    // here instead of leaving a visible prompt that no longer receives keys.
    input.addEventListener("focusout", () => {
        setTimeout(() => {
            if (!root || root.style.display !== "flex") return
            if (root.contains(document.activeElement)) return
            const dismissed = cancel
            if (!dismissed) return
            close()
            dismissed()
        }, 0)
    })

    root.append(prompt, input)
    document.documentElement.appendChild(root)
}

function close(): void {
    setOpen(false)
    if (root) root.style.display = "none"
    submit = null
    cancel = null
}

/** Hide a visible prompt and run its cancel callback. Only one prompt is
 * shown at a time; a new request supersedes the previous one instead of
 * stacking prompts on top of each other. */
function cancelOpenPrompt(): void {
    if (root?.style.display !== "flex") return
    const dismissed = cancel
    close()
    dismissed?.()
}

function openLocal(prompt: string, onSubmit: Submit, onCancel?: Cancel): void {
    cancelOpenPrompt()
    ensure()
    if (!root || !input) return
    ensureFocusGuard()
    // Mark the prompt open before focusing: the page's blur/focus handler can
    // call editor.focus() on the same task.
    setOpen(true)
    const promptElement = root.querySelector<HTMLElement>(`#${PROMPT_ID}`)
    if (promptElement) promptElement.textContent = prompt
    input.value = ""
    root.style.display = "flex"
    submit = onSubmit
    cancel = onCancel ?? null
    input.focus()
}

// --------------------------------------------------------- cross-frame path

interface RemotePrompt {
    id: string
    timer: ReturnType<typeof setTimeout> | undefined
    onSubmit: Submit
    onCancel?: Cancel
}

const CHANNEL = "vimceratops-commandline"
let nextId = 0
/** The prompt this (child) frame is waiting for the top frame to answer. */
let remote: RemotePrompt | null = null

function requestFromTop(
    prompt: string,
    onSubmit: Submit,
    onCancel?: Cancel,
): void {
    const id = `${Date.now().toString(36)}-${++nextId}`
    const pending: RemotePrompt = { id, timer: undefined, onSubmit, onCancel }
    remote = pending
    ensureFocusGuard()
    // Set before postMessage: the editor blurs and the page may call
    // editor.focus() during the top-frame round-trip.
    setOpen(true)
    pending.timer = setTimeout(() => {
        if (remote !== pending) return
        remote = null
        // The top frame did not acknowledge: it has no content script, so the
        // best available surface is this frame's own document.
        openLocal(prompt, onSubmit, onCancel)
    }, ACK_TIMEOUT_MS)
    try {
        const top = window.top
        if (!top || top === window) throw new Error("no top frame")
        top.postMessage(
            { __vimceratops: CHANNEL, kind: "open", id, prompt },
            "*",
        )
    } catch (_) {
        clearTimeout(pending.timer)
        remote = null
        openLocal(prompt, onSubmit, onCancel)
    }
}

/** Open the search prompt, in the top frame when this frame is an iframe. */
export function openCommandline(
    prompt: string,
    onSubmit: Submit,
    onCancel?: Cancel,
): void {
    if (TOP) openLocal(prompt, onSubmit, onCancel)
    else requestFromTop(prompt, onSubmit, onCancel)
}

export function isCommandlineElement(target: EventTarget | null): boolean {
    return !!(target as Element | null)?.closest?.(`#${ROOT_ID}`)
}

if (TOP) {
    // A child frame asks us to render its prompt. Reply through the same
    // WindowProxy that sent the request, so nested frames work without
    // knowing the frame tree.
    interface TopRequest {
        id: string
        source: Window
        replied: boolean
    }

    function reply(
        request: TopRequest,
        kind: "ack" | "result",
        value: string | null = null,
    ): void {
        if (kind === "result") {
            if (request.replied) return
            request.replied = true
        }
        try {
            request.source.postMessage(
                {
                    __vimceratops: CHANNEL,
                    kind,
                    id: request.id,
                    value,
                },
                "*",
            )
        } catch (_) {
            // The requesting frame navigated away.
        }
    }

    window.addEventListener("message", event => {
        const data = event.data
        if (!data || data.__vimceratops !== CHANNEL || data.kind !== "open")
            return
        if (!event.source || event.source === window) return
        if (typeof data.id !== "string" || typeof data.prompt !== "string")
            return
        const request: TopRequest = {
            id: data.id,
            source: event.source as Window,
            replied: false,
        }
        reply(request, "ack")
        openLocal(
            data.prompt,
            value => reply(request, "result", value),
            () => reply(request, "result", null),
        )
    })
} else {
    window.addEventListener("message", event => {
        // Only the top frame may answer: a page script in this frame cannot
        // post as its own top window.
        if (event.source !== window.top) return
        const data = event.data
        if (!data || data.__vimceratops !== CHANNEL) return
        const pending = remote
        if (!pending || data.id !== pending.id) return
        if (data.kind === "ack") {
            clearTimeout(pending.timer)
            pending.timer = undefined
            return
        }
        if (data.kind !== "result") return
        clearTimeout(pending.timer)
        remote = null
        // Clear before the callback restores the editor: that focus call must
        // not be refused by the guard.
        setOpen(false)
        if (typeof data.value === "string") pending.onSubmit(data.value)
        else pending.onCancel?.()
    })
}

// Install at content-script start, like Tridactyl: page scripts run later and
// may capture the focus method, and the wrapper is inert until a prompt opens.
ensureFocusGuard()
