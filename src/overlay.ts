/**
 * The one cross-frame overlay channel.
 *
 * Child frames publish their UI state (badge status, keycast sequence) and
 * prompt requests to the top frame over one envelope; the top frame answers a
 * prompt through the same channel. The channel lives in the page's window, so
 * it is observable and forgeable by page scripts and must carry no privileged
 * data.
 *
 * One trust rule: a top frame accepts messages from a subordinate frame and
 * never from itself; a child accepts only messages whose source is the top
 * frame. Subscribers see only the topic they asked for and a validated shape.
 */
import { IS_TOP } from "./frame"
import { error } from "./shell/log"

export const EXTERNAL_TTL = 2500

export type OverlayMessage =
    | {
          topic: "status"
          active: boolean
          mode: unknown
          suffix: unknown
      }
    | {
          topic: "keycast"
          active: boolean
          mode: unknown
          keys: unknown
          action: unknown
          rect: unknown
      }
    | { topic: "prompt-open"; id: string; prompt: string }
    | { topic: "prompt-ack"; id: string }
    | { topic: "prompt-result"; id: string; value: string | null }

export type OverlayHandler = (
    message: OverlayMessage,
    source: MessageEventSource | null,
) => void

const TAG = "__vimceratopsOverlay"
const subscribers = new Set<OverlayHandler>()
let installed = false

function trusted(event: MessageEvent): boolean {
    if (IS_TOP) return !!event.source && event.source !== window
    return event.source === window.top
}

function isMessage(value: unknown): value is OverlayMessage {
    if (!value || typeof value !== "object") return false
    const topic = (value as { topic?: unknown }).topic
    return topic === "status" || topic === "keycast" ||
        topic === "prompt-open" || topic === "prompt-ack" ||
        topic === "prompt-result"
}

function install(): void {
    if (installed) return
    installed = true
    window.addEventListener("message", event => {
        if (!trusted(event)) return
        const envelope = event.data as Record<string, unknown> | null
        if (!envelope || envelope[TAG] === undefined) return
        const message = envelope[TAG]
        if (!isMessage(message)) return
        for (const handler of subscribers) {
            try {
                handler(message, event.source)
            } catch (failure) {
                error("overlay handler failed", failure)
            }
        }
    })
}

/** Subscribe to the channel. All subscribers share one window listener. */
export function onOverlay(handler: OverlayHandler): void {
    subscribers.add(handler)
    install()
}

/** Post a message to the top frame. False when there is no reachable top. */
export function publish(message: OverlayMessage): boolean {
    try {
        const top = window.top
        if (!top || top === window) return false
        top.postMessage({ [TAG]: message }, "*")
        return true
    } catch (_) {
        return false
    }
}

/** Answer a message through the WindowProxy that sent it. */
export function reply(
    source: MessageEventSource | null,
    message: OverlayMessage,
): void {
    if (!source) return
    try {
        ;(source as Window).postMessage({ [TAG]: message }, "*")
    } catch (_) {
        // The requesting frame navigated away.
    }
}
