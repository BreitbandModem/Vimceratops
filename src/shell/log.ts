/** Debug logging, gated by the `debug` setting. */
import { settings } from "../settings"

export function log(...args: unknown[]): void {
    if (settings.debug) console.info("[vimceratops]", ...args)
}
