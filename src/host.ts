/** Guest client for the optional Tridactyl external interface.
 *
 * The interface is optional: a missing, unpatched or disabled Tridactyl makes
 * every request fail quickly, and the caller falls back to the guest's own
 * behaviour (blur-based release, no host hint).
 */

import { deepActiveElement } from "./target"
import { IS_EMBEDDED } from "./frame"
import { settings } from "./settings"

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
export const PING_TIMEOUT_MS = 500

export type HostStatus = "selected" | "cancelled" | "unavailable"

export interface HintTarget {
    tag: string
    id: string
    href?: string
}

export interface HostResponse {
    ok: boolean
    error?: string
    api?: string
    version?: number
    commands?: string[]
    mode?: string
    editable?: boolean
    hintActive?: boolean
    status?: HostStatus
    target?: HintTarget
    bindings?: Record<string, string[]>
    handled?: boolean
}

export interface HostHintResult {
    status: HostStatus
    target?: HintTarget
    error?: string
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

/** Probe for the interface. This must round-trip through the content script
 * so a disabled/superignored tab fails instead of being reported as ready. */
export async function pingHost(timeoutMs = PING_TIMEOUT_MS): Promise<boolean> {
    const response = await sendHostRequest("ping", [], timeoutMs)
    return (
        !!response &&
        response.ok === true &&
        response.api === HOST_API &&
        response.version === HOST_VERSION &&
        Array.isArray(response.commands) &&
        response.commands.includes("hint")
    )
}

function hintResult(response: HostResponse): HostHintResult {
    if (response.status === "selected")
        return { status: "selected", target: response.target }
    if (response.status === "unavailable")
        return {
            status: "unavailable",
            error: response.error || "hint unavailable",
        }
    return { status: "cancelled" }
}

/** Ask Tridactyl to run its normal hint mode and wait for selection or
 * cancellation. `args` carries the small validated flag subset from a
 * `hintRules` entry. An older host rejects arguments; that case retries the
 * plain hint once, so the default visual map keeps working. There is
 * deliberately no timeout: hints may stay open while the user reads. */
export async function requestHostHint(
    args: string[] = [],
): Promise<HostHintResult> {
    let response = await sendHostRequest("hint", args, 0)
    if (response && response.ok !== true && args.length) {
        // Old hosts answer "hint takes no arguments"; a bad selector can also
        // fail before hint mode starts. Retry the plain hint rather than
        // leaving visual `f` dead.
        response = await sendHostRequest("hint", [], 0)
    }
    if (!response) return { status: "unavailable", error: "host unavailable" }
    if (response.ok !== true)
        return {
            status: "unavailable",
            error: response.error || "host rejected hint",
        }
    return hintResult(response)
}

/** Ask Tridactyl for the canonical keys in the requested external contexts.
 * Only keys cross the channel; the commands stay in Tridactyl and are run by
 * `requestHostRunBinding`. Any failure yields an empty map, so an old or
 * missing host simply leaves the guest maps unchanged. */
export async function fetchHostBindings(
    contexts: string[],
    timeoutMs = PING_TIMEOUT_MS,
): Promise<Record<string, string[]>> {
    if (!contexts.length) return {}
    const response = await sendHostRequest("bindings", contexts, timeoutMs)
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
 * is no timeout: the host owns the keyboard until the binding, for example a
 * hint, finishes. A stale key answers with `handled: false`. */
export async function requestHostRunBinding(
    context: string,
    key: string,
): Promise<{ handled: boolean }> {
    const response = await sendHostRequest("runbinding", [context, key], 0)
    if (!response || response.ok !== true) return { handled: false }
    return { handled: response.handled === true }
}

/** Blur the editor and ask Tridactyl to enter normal mode. The blur happens
 * first so the current editor never keeps the host in insert. The host call
 * is best effort; the guest's own blur remains the fallback. */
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
            // Some wrappers refuse blur; unfocus below is the second attempt.
        }
    }

    const unfocused = await sendHostRequest("unfocus", [], PING_TIMEOUT_MS)
    if (!unfocused || unfocused.ok !== true) return
    const response = await sendHostRequest("mode", ["normal"], PING_TIMEOUT_MS)
    if (settings.debug && response?.ok === true && response.editable) {
        console.info(
            "[vimceratops] host release finished with an editable element focused",
        )
    }
}

/** Tridactyl's controller only hooks the top frame and same-origin frames.
 * A guest in a cross-origin frame would otherwise hint the top page, and the
 * external binding namespace is likewise resolved in the top frame. */
export function hostHintUsableHere(): boolean {
    if (IS_EMBEDDED) return false
    if (window.top === window) return true
    try {
        return !!window.top?.document
    } catch (_) {
        return false
    }
}
