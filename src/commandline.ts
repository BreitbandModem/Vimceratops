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

type Submit = (value: string) => void
type Cancel = () => void

let root: HTMLDivElement | null = null
let input: HTMLInputElement | null = null
let submit: Submit | null = null
let cancel: Cancel | null = null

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

    root.append(prompt, input)
    document.documentElement.appendChild(root)
}

function close(): void {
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
        if (typeof data.value === "string") pending.onSubmit(data.value)
        else pending.onCancel?.()
    })
}
