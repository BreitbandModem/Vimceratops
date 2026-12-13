/**
 * The command-scoped editor session: the editor, its surface and its site
 * policy resolved once per dispatched command.
 *
 * The session is the first step of the implementation plan
 * (`docs/IMPLEMENTATION_PLAN.md`, WS1). It does not change command
 * behaviour: a command that only needs the surface keeps calling
 * `sessionFor(element).surface`, but repeated calls inside one dispatch share
 * one resolution instead of re-running the driver chain.
 *
 * Lifetime: `router.runCommand` brackets a dispatch with `beginEditorSession`
 * / `endEditorSession`. Sessions nest per element (counted repeats, recursive
 * helpers), so `sessionFor` returns the innermost active session or a fresh
 * one when a command is invoked directly outside the router (unit tests).
 * Snapshots are deliberately **not** cached on the session: commands apply
 * edits and then re-snapshot, and a counted command repeats inside the same
 * dispatch. The surface's own lazy snapshot remains the cache unit.
 */
import { settings } from "../settings"
import {
    ApplyResult,
    BlockRef,
    EditPlan,
    EditingSurface,
    Offset,
    Snapshot,
} from "./surface/contract"
import { surfaceFor } from "./surface/resolver"
import { dispatchSiteKey, SitePolicy, sitePolicy } from "./sites/policies"
import { SemanticKey } from "./sites/keys"
import { isDomEditor } from "./native_selection"

export type EditorKind = "flat" | "dom" | "model" | "native"

export interface EditorSession {
    readonly element: HTMLElement
    /** The substrate the session resolved, or `"native"` for a key-only
     * target with no surface. A contenteditable host that cannot resolve a
     * block model stays `"dom"` so the generic rich lanes still decline
     * instead of silently falling into the flat path. */
    readonly kind: EditorKind
    /** Resolved once per session; null when no driver can serve the element. */
    readonly surface: EditingSurface | null
    /** The first matching site policy, or null. */
    readonly policy: SitePolicy | null
    /** True for the Docs accessibility mirror: the surface, if any, is not
     * authoritative for whole-document reads. */
    readonly keyOnly: boolean

    /** A fresh snapshot of the surface's current state, or null. */
    snapshot(): Snapshot | null
    apply(plan: EditPlan, expect?: number): ApplyResult
    setSelection(anchor: Offset, head?: Offset): boolean
    setCaretInBlock(block: BlockRef, offset: Offset): boolean
    transaction<T>(label: string, fn: () => T): T
    /** Dispatch one semantic operation through the page's own key recipe.
     * Only key-only targets accept it; a regular surface returns false so
     * the caller keeps its normal path. */
    nativeKey(semantic: SemanticKey): boolean
    focus(): void
    reveal(offset: Offset): void
    undo(): boolean
    redo(): boolean
}

class EditorSessionImpl implements EditorSession {
    readonly element: HTMLElement
    private surfaceValue: EditingSurface | null | undefined
    private policyValue: SitePolicy | null | undefined
    private logged = false

    constructor(element: HTMLElement) {
        this.element = element
    }

    get kind(): EditorKind {
        const surface = this.surface
        if (surface) return surface.capabilities.substrate
        return isDomEditor(this.element) ? "dom" : "native"
    }

    get surface(): EditingSurface | null {
        if (this.surfaceValue === undefined) {
            try {
                this.surfaceValue = surfaceFor(this.element)
            } catch (_) {
                this.surfaceValue = null
            }
            this.noteResolution()
        }
        return this.surfaceValue
    }

    get policy(): SitePolicy | null {
        if (this.policyValue === undefined) {
            try {
                this.policyValue = sitePolicy(this.element)
            } catch (_) {
                this.policyValue = null
            }
        }
        return this.policyValue
    }

    get keyOnly(): boolean {
        return !!this.policy?.keyOnly
    }

    snapshot(): Snapshot | null {
        return this.surface?.snapshot() ?? null
    }

    apply(plan: EditPlan, expect?: number): ApplyResult {
        return this.surface?.apply(plan, expect) ?? {
            applied: false,
            reason: "unsupported",
        }
    }

    setSelection(anchor: Offset, head?: Offset): boolean {
        return this.surface?.setSelection(anchor, head) ?? false
    }

    setCaretInBlock(block: BlockRef, offset: Offset): boolean {
        return this.surface?.setCaretInBlock?.(block, offset) ?? false
    }

    transaction<T>(label: string, fn: () => T): T {
        return this.surface ? this.surface.transaction(label, fn) : fn()
    }

    nativeKey(semantic: SemanticKey): boolean {
        if (!this.keyOnly) return false
        try {
            return dispatchSiteKey(this.element, semantic)
        } catch (_) {
            return false
        }
    }

    focus(): void {
        if (this.surface) this.surface.focus()
        else this.element.focus()
    }

    reveal(offset: Offset): void {
        this.surface?.reveal(offset)
    }

    undo(): boolean {
        return this.surface?.undo() ?? false
    }

    redo(): boolean {
        return this.surface?.redo() ?? false
    }

    private noteResolution(): void {
        if (!settings.debug || this.logged) return
        this.logged = true
        console.info(
            "[vimceratops] session",
            this.surfaceValue ? this.surfaceValue.id : "no-surface",
            this.keyOnly ? "key-only" : "",
        )
    }
}

/** Active sessions per element, innermost last. A stack (rather than one
 * slot) keeps nested dispatches and counted repeats from clobbering each
 * other while still letting `sessionFor` find the current resolution. */
const activeSessions = new WeakMap<HTMLElement, EditorSession[]>()

/** Open a session for one dispatch. The caller must close it in `finally`. */
export function beginEditorSession(element: HTMLElement): EditorSession {
    const session = new EditorSessionImpl(element)
    const stack = activeSessions.get(element)
    if (stack) stack.push(session)
    else activeSessions.set(element, [session])
    return session
}

/** Close a session opened by `beginEditorSession`. A missing entry is a
 * harmless double-close; the stack never keeps a closed session. */
export function endEditorSession(
    element: HTMLElement,
    session: EditorSession,
): void {
    const stack = activeSessions.get(element)
    if (!stack) return
    const index = stack.lastIndexOf(session)
    if (index >= 0) stack.splice(index, 1)
    if (!stack.length) activeSessions.delete(element)
}

/** The innermost active session for `element`, or a fresh uncached one when
 * called outside a dispatch (direct command tests, one-off helpers). */
export function sessionFor(element: HTMLElement): EditorSession {
    const stack = activeSessions.get(element)
    const active = stack?.[stack.length - 1]
    return active ?? new EditorSessionImpl(element)
}
