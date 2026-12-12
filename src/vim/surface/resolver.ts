/**
 * The surface resolver: model drivers first, then the substrate drivers. A
 * code editor is a textarea or contenteditable whose DOM is a mirror, so a
 * model driver that can prove identity takes precedence over the mirror the
 * page exposes. When no model driver claims the element, the flat driver
 * serves input/textarea and the DOM driver serves a contenteditable host.
 *
 * The DOM driver sits after the flat substrate by construction: flat matches
 * only input/textarea and contenteditable never matches it, so the two
 * fall-throughs cannot collide. (The driver list below is tried in order;
 * `flatSurfaceFor` is the final fallback after every driver declines.)
 *
 * Key-only profiles stay safe by construction: `flatSurfaceFor` refuses them,
 * so a key-only element is served only by a model driver whose identity probe
 * passed. Ace's model surface serves both reads and writes; a code-editor
 * mirror (`textarea` inside `.ace_editor`) is also refused structurally, so a
 * real editor whose model cannot be reached declines instead of running the
 * engine against its windowed mirror.
 *
 * The driver list is injectable so unit tests can exercise ordering without a
 * page realm. Production call sites use the default list unchanged.
 */
import { EditingSurface } from "./contract"
import { flatSurfaceFor } from "./drivers/flat"
import { aceDriver } from "./drivers/ace"
import { domDriver } from "./drivers/dom"

/** One model driver. `matches` is a cheap structural test; identity is
 * proven in `create`, which returns null on any doubt. */
export interface SurfaceDriver {
    id: string
    substrate: "flat" | "dom" | "model"
    matches(elem: HTMLElement): boolean
    create(elem: HTMLElement): EditingSurface | null
}

const defaultDrivers: readonly SurfaceDriver[] = [aceDriver, domDriver]

/** The best surface for `elem`, or null when no driver can serve it. A
 * throwing driver declines rather than escaping into the key loop. */
export function surfaceFor(
    elem: HTMLElement | null | undefined,
    drivers: readonly SurfaceDriver[] = defaultDrivers,
): EditingSurface | null {
    if (!elem) return null
    for (const driver of drivers) {
        try {
            if (!driver.matches(elem)) continue
        } catch (_) {
            continue
        }
        try {
            const surface = driver.create(elem)
            if (surface) return surface
        } catch (_) {
            // Decline; the next driver (and the flat lane) still gets a turn.
        }
    }
    return flatSurfaceFor(elem)
}
