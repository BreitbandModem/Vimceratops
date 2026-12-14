/**
 * The Ace editing surface: Ace's own `session` and `selection`, reached
 * through the page's own objects. The hidden textarea the engine resolves is
 * only Ace's input mirror; reads run against the document the editor
 * actually renders.
 *
 * Page access goes through `wrappedJSObject`, never `eval`. Firefox applies
 * the page's Content Security Policy to `window.eval` from a content script,
 * so a strict page (the AWS console, GitHub) throws an EvalError and a bridge
 * compiled that way silently declines every command. `wrappedJSObject` is the
 * page's object itself, so Ace's expando back-reference (`container.env.editor`)
 * and its methods are reachable without evaluating a string.
 *
 * Offsets are UTF-16 code units. Ace documents are JavaScript strings with
 * hard breaks as `\n`, and `document.positionToIndex`/`indexToPosition` count
 * the same code units, so engine offsets and Ace positions map directly.
 * `caretBlock` uses the shared `textspans` math over `session.getValue()`.
 *
 * Freshness: this driver is `"always"` by decision for M2 - every `snapshot()`
 * performs one page-object read of the value, selection and wrap mode, the
 * same per-command economics the flat substrate already pays. The upgrade
 * path (when a measured long-document case demands it) is to subscribe to the
 * session's change signal, keep a version, and declare `"versioned"`.
 *
 * Fail-closed chain: `create()` returns null on any doubt - no `.ace_editor`
 * ancestor, no page object, no `container.env.editor`, a failed identity
 * probe, or any page call throwing. The resolver then declines rather than
 * editing the windowed mirror. Surface methods never throw: a failed read
 * degrades to an empty snapshot (so a motion declines), and the element's
 * cache entry is dropped so the next resolve re-probes.
 */
import { isTextInput } from "../editor_utils"
import {
    ApplyResult,
    BlockRef,
    BlockView,
    EditPlan,
    EditingSurface,
    LineSpan,
    Offset,
    Snapshot,
    SurfaceCapabilities,
    UnitSpan,
} from "../vim/snapshot"
import { blockAt, lineSpans } from "../vim/textspans"
import { pageObject } from "./page_realm"

interface AceSelection {
    anchor: Offset
    head: Offset
}

interface AceState {
    text: string
    selection: AceSelection
    wrapping: boolean
}

/** The created surface per editor textarea. Dropped when any page read or
 * write fails, so the next resolve re-probes. */
const aceSurfaces = new WeakMap<HTMLElement, AceSurface>()

/** Why the last `create()` declined, for the debug reporter. Only written on
 * a failed create, never read on the command path. */
const aceDeclines = new WeakMap<HTMLElement, string>()

function decline(element: HTMLElement, reason: string): null {
    aceDeclines.set(element, reason)
    return null
}

/** The reason `create()` last declined this element, or null. Diagnostics
 * only: the debug reporter in `resolve.ts` prints it once per element. */
export function aceDeclineReason(element: HTMLElement): string | null {
    return aceDeclines.get(element) ?? null
}

const aceCapabilities: SurfaceCapabilities = {
    substrate: "model",
    freshness: "always",
    identity: "probed",
    windowed: false,
    history: "editor",
    selectionDirection: true,
    units: true,
    // Replaced by the live getter below; Ace reports its own wrap mode.
    wrapping: false,
    nativeInput: "hidden",
}

class AceSnapshot implements Snapshot {
    readonly version: number
    readonly selection: AceSelection
    readonly caretBlock: BlockView
    private readonly source: string
    private textValue: string | undefined
    private lineValue: LineSpan[] | undefined
    private unitValue: UnitSpan[] | undefined

    constructor(
        version: number,
        source: string,
        selection: AceSelection,
    ) {
        this.version = version
        this.source = source
        this.selection = { anchor: selection.anchor, head: selection.head }
        this.caretBlock = blockAt(source, selection.head)
    }

    text(): string {
        this.textValue ??= this.source
        return this.textValue
    }

    lines(): LineSpan[] {
        this.lineValue ??= lineSpans(this.source)
        return this.lineValue
    }

    units(): UnitSpan[] {
        this.unitValue ??= lineSpans(this.source).map((line) => ({
            from: line.from,
            to: line.to,
            kind: "block" as const,
        }))
        return this.unitValue
    }
}

/** The surface for one Ace editor, bound to the textarea the engine
 * resolved and the `.ace_editor` container that owns it. */
export class AceSurface implements EditingSurface {
    readonly id = "ace-surface"

    private readonly element: HTMLElement
    private readonly container: HTMLElement
    private versionValue = 0
    private wrapModeValue = false

    constructor(element: HTMLElement, container: HTMLElement) {
        this.element = element
        this.container = container
    }

    /** Live from the editor: the last page read refreshes the wrap flag, so a
     * page that toggles wrapping is reflected on the next command. */
    get capabilities(): SurfaceCapabilities {
        return { ...aceCapabilities, wrapping: this.wrapModeValue }
    }

    /** The page's editor object, or null when the DOM no longer proves one.
     * The identity check is two-way: the container's own expando must point
     * at an editor that reports the same container. */
    private editor(): any | null {
        if (!this.element.isConnected || !this.container.isConnected) return null
        try {
            const container = pageObject(this.container)
            const editor = container?.env?.editor
            if (!editor || !editor.container || editor.container !== container)
                return null
            const session = editor.session
            if (
                !session ||
                typeof session.getValue !== "function" ||
                typeof session.getSelection !== "function" ||
                typeof session.getDocument !== "function"
            )
                return null
            return editor
        } catch (_) {
            return null
        }
    }

    /** Prove the back-reference both ways before the driver caches us. */
    probe(): boolean {
        try {
            return !!this.editor() && this.container.contains(this.element)
        } catch (_) {
            return false
        }
    }

    snapshot(): Snapshot {
        const state = this.readState()
        return new AceSnapshot(
            this.versionValue,
            state?.text ?? "",
            state?.selection ?? { anchor: 0, head: 0 },
        )
    }

    /** The fake's gate order, kept identical across drivers: stale, then
     * from/to bounds, then select bounds against the new length. */
    apply(plan: EditPlan, expect?: number): ApplyResult {
        if (expect !== undefined && expect !== this.versionValue)
            return { applied: false, reason: "stale" }
        const state = this.readState()
        if (!state) return { applied: false, reason: "unsupported" }
        const length = state.text.length
        if (!(plan.from >= 0 && plan.from <= plan.to && plan.to <= length))
            return { applied: false, reason: "rejected" }
        const select = plan.select ?? { anchor: plan.from }
        const head = select.head ?? select.anchor
        const newLength = length - (plan.to - plan.from) + plan.text.length
        if (
            !(
                select.anchor >= 0 &&
                select.anchor <= newLength &&
                head >= 0 &&
                head <= newLength
            )
        )
            return { applied: false, reason: "rejected" }

        if (!this.replace(plan.from, plan.to, plan.text))
            return { applied: false, reason: "unsupported" }
        this.versionValue++
        this.setSelection(select.anchor, head)
        return { applied: true, version: this.versionValue }
    }

    setSelection(anchor: Offset, head?: Offset): boolean {
        const editor = this.editor()
        if (!editor) return false
        const nextHead = head ?? anchor
        try {
            const selection = editor.session.getSelection()
            selection.setSelectionRange(
                this.range(editor, Math.min(anchor, nextHead), Math.max(anchor, nextHead)),
                nextHead < anchor,
            )
            return true
        } catch (_) {
            this.invalidate()
            return false
        }
    }

    /** Ace's offsets are already global: a block id is its line-start offset,
     * so the block-local write is the same page-object selection call. */
    setCaretInBlock(block: BlockRef, offset: Offset): boolean {
        if (typeof block !== "number") return false
        if (!(offset >= 0)) return false
        return this.setSelection(block + offset)
    }

    focus(): void {
        const editor = this.editor()
        if (!editor) return
        try {
            editor.focus()
        } catch (_) {
            this.invalidate()
        }
    }

    reveal(offset: Offset): void {
        const editor = this.editor()
        if (!editor) return
        try {
            const position = editor.session.getDocument().indexToPosition(offset)
            editor.renderer.scrollCursorIntoView(position, 0.5)
        } catch (_) {
            this.invalidate()
        }
    }

    undo(): boolean {
        return this.history("undo")
    }

    redo(): boolean {
        return this.history("redo")
    }

    /** Ace's undo manager merges synchronously issued deltas into one group
     * until its inform-undo timer runs. `startNewGroup()` is the one-call
     * boundary: open before the sequence and close after it, so the next
     * command does not join. M3 exercises real grouping (3p, dot-repeat). */
    transaction<T>(_label: string, fn: () => T): T {
        this.group()
        try {
            return fn()
        } finally {
            this.group()
        }
    }

    private group(): void {
        const editor = this.editor()
        if (!editor) return
        try {
            editor.session.getUndoManager().startNewGroup()
        } catch (_) {
            this.invalidate()
        }
    }

    private history(operation: "undo" | "redo"): boolean {
        const editor = this.editor()
        if (!editor) return false
        try {
            const manager = editor.session.getUndoManager()
            const changed = operation === "undo" ? manager.undo() : manager.redo()
            if (!changed) return false
            this.versionValue++
            return true
        } catch (_) {
            this.invalidate()
            return false
        }
    }

    /** A page-owned Ace range for the given engine offsets.
     *
     * `Selection.getRange()` returns a fresh page-realm `Range`, and it is
     * reused rather than constructing `{start, end}` here: page code cannot
     * read the properties of a content-script object, so an editor API would
     * see an empty range. */
    private range(editor: any, from: Offset, to: Offset): any {
        const document = editor.session.getDocument()
        const range = editor.session.getSelection().getRange()
        range.start = document.indexToPosition(from)
        range.end = document.indexToPosition(to)
        return range
    }

    private replace(from: Offset, to: Offset, text: string): boolean {
        const editor = this.editor()
        if (!editor) return false
        try {
            editor.session.replace(this.range(editor, from, to), text)
            return true
        } catch (_) {
            this.invalidate()
            return false
        }
    }

    private readState(): AceState | null {
        const editor = this.editor()
        if (!editor) return null
        try {
            const session = editor.session
            const selection = session.getSelection()
            const range = selection.getRange()
            const document = session.getDocument()
            const backwards = !!selection.isBackwards()
            const anchor = document.positionToIndex(
                backwards ? range.end : range.start,
            )
            const head = document.positionToIndex(
                backwards ? range.start : range.end,
            )
            const text = session.getValue()
            if (
                typeof text !== "string" ||
                typeof anchor !== "number" ||
                typeof head !== "number"
            ) {
                this.invalidate()
                return null
            }
            const wrapping = !!session.getUseWrapMode()
            this.wrapModeValue = wrapping
            return {
                text: text,
                selection: { anchor: anchor, head: head },
                wrapping: wrapping,
            }
        } catch (_) {
            this.invalidate()
            return null
        }
    }

    private invalidate(): void {
        aceSurfaces.delete(this.element)
    }
}

/** Finder and factory for Ace editors. Matches the hidden textarea the engine
 * resolves; `create` proves the back-reference both ways before caching. */
export const aceDriver = {
    id: "ace",
    substrate: "model" as const,

    matches(elem: HTMLElement): boolean {
        if (!isTextInput(elem)) return false
        try {
            return !!elem.closest(".ace_editor")
        } catch (_) {
            return false
        }
    },

    create(elem: HTMLElement): EditingSurface | null {
        if (!isTextInput(elem)) return null
        const cached = aceSurfaces.get(elem)
        if (cached) return cached

        let container: Element | null = null
        try {
            container = elem.closest(".ace_editor")
        } catch (_) {
            return decline(elem, "no .ace_editor ancestor")
        }
        if (!container) return decline(elem, "no .ace_editor ancestor")

        const surface = new AceSurface(elem, container as HTMLElement)
        if (!surface.probe())
            return decline(elem, "page object has no matching env.editor")
        aceSurfaces.set(elem, surface)
        aceDeclines.delete(elem)
        return surface
    },
}
