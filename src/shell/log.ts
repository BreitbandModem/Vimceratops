/** Debug logging, gated by the `debug` setting. */
import { settings } from "../settings"

const PREFIX = "[vimceratops]"

export function log(...args: unknown[]): void {
    if (settings.debug) console.info(PREFIX, ...args)
}

/** Unexpected-but-recoverable behaviour: a rejected adapter, a declined
 * command, a broken page assumption. Gated like `log` so an ordinary page's
 * console stays clean. */
export function warn(...args: unknown[]): void {
    if (settings.debug) console.warn(PREFIX, ...args)
}

/** A caught failure. Always logged: genuine errors should not depend on the
 * verbose debug switch. */
export function error(...args: unknown[]): void {
    console.error(PREFIX, ...args)
}

/** A short stable description of an element for debug logs. */
export function describeElement(element: Element | null | undefined): string {
    if (!element) return "(none)"
    const tag = (element.tagName || "element").toLowerCase()
    const id = element.id ? `#${element.id}` : ""
    let classes = ""
    try {
        const list = Array.from(element.classList ?? [])
        if (list.length) classes = "." + list.slice(0, 3).join(".")
    } catch (_) {
        // Cross-realm quirks: the tag and id are enough.
    }
    const label = element.getAttribute?.("aria-label")
    const aria = label ? ` [aria-label=${JSON.stringify(label)}]` : ""
    return `<${tag}${id}${classes}>${aria}`
}
