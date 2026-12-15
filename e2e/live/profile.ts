/** A real-website profile for the on-demand live matrix probe.
 *
 * The profile supplies what a sandbox gets from its page bundle: how to focus
 * the editor, how long its model needs to settle, and a probe script that
 * implements the DOM oracle (`window.__vimLive`) on the real page. */
import type { MatrixEditor } from "../matrix"
import type { MatrixGroup } from "../sandboxes/cases"
import type {
    Sandbox,
    SandboxCapabilities,
    SandboxKind,
    SurfaceRequirement,
} from "../sandboxes/registry"

/** A live-only recipe for product behaviour that the shared matrix cannot
 * assert through text alone, such as an editor-specific block structure. */
export interface LiveSiteCase {
    id: string
    group: MatrixGroup
    heavy?: boolean
    run: (editor: MatrixEditor) => Promise<void>
}

export interface LiveSiteProfile {
    id: string
    name: string
    /** Start URL opened before the manual login/navigation pause. */
    url: string
    /** Public playground with no login or manual navigation: open `url`
     * directly, skip the prompt and do not save/restore a session. */
    public?: boolean
    /** Seed the fixture through the probe's `resetDocument` model helper
     * instead of driving the page UI with native keys. Model editors whose
     * playground enables auto-close/input rules need this. */
    resetMode?: "ui" | "probe"
    /** Sandbox kind used for matrix case applicability. */
    kind: SandboxKind
    supports?: SurfaceRequirement[]
    capabilities?: SandboxCapabilities
    fixture?: string
    skip?: string[]
    /** CSS selector clicked to focus the editor. */
    focus: string
    /** Selector for the page title, used to create the first body block on an
     * empty editor page. */
    title?: string
    /** Selector proving a restored session landed on the editor page (defaults
     * to `focus`; useful when an empty page has no editable block yet). */
    ready?: string
    /** Delay after a caret placement / mode change, for async site models. */
    settleMs?: number
    /** How long the caret oracle may lag a completed motion. */
    caretWaitMs?: number
    /** Default wait budget for document reads and mode changes. */
    timeoutMs?: number
    /** Script evaluated in the page realm that defines `window.__vimLive`. */
    probe: string
    /** Extra live-only cases appended to the shared matrix for this site. */
    cases?: LiveSiteCase[]
    /** Known real-site deviations, keyed by matrix case id. */
    knownDeviations?: Record<string, string>
}

/** Adapt a live profile to the sandbox-shaped descriptor used by the coverage
 * and applicability helpers. */
export function liveSandbox(profile: LiveSiteProfile): Sandbox {
    return {
        id: profile.id,
        page: "",
        bundle: "",
        kind: profile.kind,
        supports: profile.supports,
        capabilities: profile.capabilities,
        fixture: profile.fixture,
        skip: profile.skip,
        knownFailures: profile.knownDeviations
            ? Object.keys(profile.knownDeviations)
            : undefined,
    }
}
