/** Guest client for the optional Tridactyl keymap-only external interface.
 *
 * The interface is optional: a missing, unpatched or disabled Tridactyl makes
 * every request fail quickly, and the caller falls back to the guest's own
 * behaviour (blur-based release, no host bindings).
 *
 * Tridactyl exposes `bindings` and `runbinding`. The guest uses `bindings` as
 * its availability probe and discovery mechanism, and `runbinding` to execute
 * the user's configured command. Tridactyl derives the per-client namespace
 * from the browser-supplied sender ID; the guest only sends contexts and keys.
 * No command text, hint arguments or hint results cross the channel.
 */

import { deepActiveElement } from "./target"
import { IS_EMBEDDED } from "./frame"

declare const browser: any

/** The fork build used for daily development comes first for local profiles;
 * upstream builds follow. A failed send rejects immediately, so trying the
 * list costs little even when only one is installed. */
export const TRIDACTYL_IDS = [
    "tridactyl.vim.fork@bidlingmeyer.dev.xpi",
    "tridactyl.vim@cmcaine.co.uk",
    "tridactyl.vim.betas@cmcaine.co.uk",
    "tridactyl.vim.betas.nonewtab@cmcaine.co.uk",
]

export const HOST_API = "tridactyl"
export const HOST_VERSION = 1
export const HOST_TIMEOUT_MS = 500

/** Guest modes discovered through `bindings`. The host-protocol context is
 * deliberately not here, so its keys are never merged into guest keymaps. */
export const DISCOVERY_CONTEXTS = ["normal", "visual", "visualline"] as const

/** Reserved protocol context for actions the guest invokes directly. Bind
 * these in `externalhost@<client-id>maps`; discovery never requests them. */
export const HOST_PROTOCOL_CONTEXT = "host"

/** Key for the deterministic release handshake. */
export const RELEASE_BINDING_KEY = "release"

export interface HostResponse {
    ok: boolean
    error?: string
    api?: string
    version?: number
    commands?: string[]
    bindings?: Record<string, string[]>
    handled?: boolean
}

let activeHostId: string | null = null

/** Forget a previously successful Tridactyl ID. */
export function resetHostCache(): void {
    activeHostId = null
}

function runtime(): any {
    try {
        return typeof browser !== "undefined" ? browser.runtime : null
    } catch (_) {
        return null
    }
}

function withTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<T> {
    if (!timeoutMs) return promise
    return new Promise<T>((resolve, reject) => {
        const timer = setTimeout(
            () => reject(new Error("host request timed out")),
            timeoutMs,
        )
        promise.then(
            value => {
                clearTimeout(timer)
                resolve(value)
            },
            error => {
                clearTimeout(timer)
                reject(error)
            },
        )
    })
}

function isHostResponse(value: unknown): value is HostResponse {
    return (
        !!value &&
        typeof value === "object" &&
        typeof (value as HostResponse).ok === "boolean"
    )
}

/** Send one command, trying the known Tridactyl IDs until one answers. A
 * responsive extension that returns ok:false is kept as the active host so a
 * policy error is not mistaken for "not installed". */
export async function sendHostRequest(
    command: string,
    args: string[] = [],
    timeoutMs = 0,
): Promise<HostResponse | null> {
    const messages = runtime()
    if (!messages?.sendMessage) return null

    const ids = activeHostId ? [activeHostId] : TRIDACTYL_IDS
    const request = {
        api: HOST_API,
        version: HOST_VERSION,
        command,
        args,
    }

    for (const id of ids) {
        try {
            const response = await withTimeout(
                messages.sendMessage(id, request) as Promise<unknown>,
                timeoutMs,
            )
            if (!isHostResponse(response)) continue
            activeHostId = id
            return response
        } catch (_) {
            // Not installed, superignored, or no content script in this tab.
        }
    }

    if (activeHostId) activeHostId = null
    return null
}

/** Ask Tridactyl for the canonical keys in the requested external contexts.
 * Only keys cross the channel; the commands stay in Tridactyl and are run by
 * `requestHostRunBinding`. Any failure yields an empty map, so an old or
 * missing host simply leaves the guest maps unchanged. */
export async function fetchHostBindings(
    contexts: readonly string[],
    timeoutMs = HOST_TIMEOUT_MS,
): Promise<Record<string, string[]>> {
    if (!contexts.length) return {}
    const response = await sendHostRequest("bindings", [...contexts], timeoutMs)
    if (!response || response.ok !== true) return {}

    const bindings: Record<string, string[]> = {}
    for (const context of contexts) {
        const keys = response.bindings?.[context]
        if (Array.isArray(keys))
            bindings[context] = keys.filter(
                (key): key is string => typeof key === "string" && !!key,
            )
    }
    return bindings
}

/** Ask Tridactyl to run the binding configured for `key` in `context`. There
 * is no timeout by default: the host owns the keyboard until the binding, for
 * example a hint, finishes. A stale key answers with `handled: false`. */
export async function requestHostRunBinding(
    context: string,
    key: string,
    timeoutMs = 0,
): Promise<{ handled: boolean }> {
    const response = await sendHostRequest(
        "runbinding",
        [context, key],
        timeoutMs,
    )
    if (!response || response.ok !== true) return { handled: false }
    return { handled: response.handled === true }
}

/** Blur the editor and ask Tridactyl to run its optional `release` binding.
 * The blur happens first so the current editor never keeps the host in insert;
 * the host call is best effort and the guest's own blur remains the fallback. */
export async function releaseToHost(editor: HTMLElement | null): Promise<void> {
    if (editor?.isConnected) {
        try {
            editor.blur()
        } catch (_) {
            // A detached editor cannot hold focus.
        }
    }
    const focused = deepActiveElement()
    if (focused && focused !== editor && typeof focused.blur === "function") {
        try {
            focused.blur()
        } catch (_) {
            // Some wrappers refuse blur; the host binding is the second attempt.
        }
    }

    await requestHostRunBinding(
        HOST_PROTOCOL_CONTEXT,
        RELEASE_BINDING_KEY,
        HOST_TIMEOUT_MS,
    )
}

/** Tridactyl's controller only hooks the top frame and same-origin frames.
 * A guest in a cross-origin frame would otherwise talk to the top page's
 * Tridactyl instance instead of the editor's own frame. */
export function hostUsableHere(): boolean {
    if (IS_EMBEDDED) return false
    if (window.top === window) return true
    try {
        return !!window.top?.document
    } catch (_) {
        return false
    }
}
