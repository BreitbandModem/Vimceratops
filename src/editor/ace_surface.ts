/**
 * The Ace editing surface: Ace's own `session` and `selection`, reached
 * through a page-realm bridge. The hidden textarea the engine resolves is
 * only Ace's input mirror; reads run against the document the editor
 * actually renders.
 *
 * Offsets are UTF-16 code units. Ace documents are JavaScript strings with
 * hard breaks as `\n`, and `document.positionToIndex`/`indexToPosition` count
 * the same code units, so engine offsets and Ace positions map directly.
 * `caretBlock` uses the shared `textspans` math over `session.getValue()`.
 *
 * Freshness: this driver is `"always"` by decision for M2 - every `snapshot()`
 * performs one page-realm read of the value, selection and wrap mode, the
 * same per-command economics the flat substrate already pays. The upgrade
 * path (when a measured long-document case demands it) is to subscribe to the
 * session's change signal, keep a version, and declare `"versioned"`.
 *
 * Fail-closed chain: `create()` returns null on any doubt - no `.ace_editor`
 * ancestor, no page realm, no `container.env.editor`, a failed identity
 * probe, or any page-realm call throwing. The resolver then falls through to
 * `flatSurfaceFor`, which structurally refuses a `.ace_editor` mirror, so a
 * real editor whose bridge fails declines rather than editing the windowed
 * mirror. Surface methods never
 * throw: a failed read degrades to an empty snapshot (so a motion declines
 * and the router's native-key fallback still fires), and the element's cache
 * entry is dropped so the next resolve re-probes or falls back.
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

interface AceSelection {
    anchor: Offset
    head: Offset
}

interface AceState {
    text: string
    selection: AceSelection
    wrapping: boolean
}

/** Reader shape of a page-realm bridge call. It receives the page elements,
 * so no page text or state is ever interpolated into the eval'd source. Only
 * primitives (string/number/boolean/null) cross the boundary. */
type PageBridge = (
    container: HTMLElement,
    elem: HTMLElement,
    op: string,
    a?: number,
    b?: number,
    c?: string,
) => boolean | string | number | null

/** One compiled bridge per window realm, as in `dom.ts`. */
const pageBridges = new WeakMap<object, PageBridge>()

/** The created surface per editor textarea. Dropped when any page-realm call
 * fails, so the next resolve re-probes or falls back to the flat lane. */
const aceSurfaces = new WeakMap<HTMLElement, AceSurface>()

/** Compile the static bridge once per window. `eval` is reached through
 * `wrappedJSObject`, so the function runs with page privileges and can see
 * Ace's expando back-reference (`container.env`), which Xray vision hides. */
function pageBridge(win: Window & typeof globalThis): PageBridge | null {
    const scope = (win as any).wrappedJSObject ?? win
    const cached = pageBridges.get(scope)
    if (cached) return cached
    const evalInPage = scope.eval
    if (typeof evalInPage !== "function") return null
    try {
        const bridge = evalInPage(`(function (container, elem, op, a, b, c) {
            function editorFor(node) {
                var editor = node && node.env && node.env.editor
                if (!editor || !editor.container || editor.container !== node)
                    return null
                var session = editor.session
                if (!session || typeof session.getValue !== "function" ||
                    typeof session.getSelection !== "function" ||
                    typeof session.getDocument !== "function")
                    return null
                return editor
            }
            var editor = null
            switch (op) {
                case "probe": {
                    editor = editorFor(container)
                    if (!editor || !container.contains(elem)) return false
                    return true
                }
                case "state": {
                    editor = editorFor(container)
                    if (!editor) return null
                    var session = editor.session
                    var selection = session.getSelection()
                    var range = selection.getRange()
                    var doc = session.getDocument()
                    var backwards = selection.isBackwards()
                    return JSON.stringify({
                        text: session.getValue(),
                        anchor: doc.positionToIndex(backwards ? range.end : range.start),
                        head: doc.positionToIndex(backwards ? range.start : range.end),
                        wrapping: !!session.getUseWrapMode(),
                    })
                }
                case "setSelection": {
                    editor = editorFor(container)
                    if (!editor) return null
                    var doc = editor.session.getDocument()
                    var head = b === undefined ? a : b
                    var start = doc.indexToPosition(Math.min(a, head))
                    var end = doc.indexToPosition(Math.max(a, head))
                    editor.session.getSelection().setSelectionRange(
                        { start: start, end: end }, head < a)
                    return true
                }
                case "replace": {
                    editor = editorFor(container)
                    if (!editor) return null
                    var doc = editor.session.getDocument()
                    editor.session.replace({
                        start: doc.indexToPosition(a),
                        end: doc.indexToPosition(b),
                    }, c === undefined ? "" : String(c))
                    return true
                }
                case "undo":
                case "redo": {
                    editor = editorFor(container)
                    if (!editor) return null
                    var manager = editor.session.getUndoManager()
                    return !!(op === "undo" ? manager.undo() : manager.redo())
                }
                case "focus": {
                    editor = editorFor(container)
                    if (!editor) return null
                    editor.focus()
                    return true
                }
                case "reveal": {
                    editor = editorFor(container)
                    if (!editor) return null
                    var position = editor.session.getDocument().indexToPosition(a)
                    editor.renderer.scrollCursorIntoView(position, 0.5)
                    return true
                }
                case "group": {
                    editor = editorFor(container)
                    if (!editor) return null
                    editor.session.getUndoManager().startNewGroup()
                    return true
                }
                default:
                    return null
            }
        })`)
        if (typeof bridge !== "function") return null
        pageBridges.set(scope, bridge)
        return bridge
    } catch (_) {
        return null
    }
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
    private readonly window: Window & typeof globalThis
    private versionValue = 0
    private wrapModeValue = false

    constructor(
        element: HTMLElement,
        container: HTMLElement,
        win: Window & typeof globalThis,
    ) {
        this.element = element
        this.container = container
        this.window = win
    }

    /** Live from the editor: the last page read refreshes the wrap flag, so a
     * page that toggles wrapping is reflected on the next command. */
    get capabilities(): SurfaceCapabilities {
        return { ...aceCapabilities, wrapping: this.wrapModeValue }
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

        if (this.call("replace", plan.from, plan.to, plan.text) !== true)
            return { applied: false, reason: "unsupported" }
        this.versionValue++
        this.setSelection(select.anchor, head)
        return { applied: true, version: this.versionValue }
    }

    setSelection(anchor: Offset, head?: Offset): boolean {
        const nextHead = head ?? anchor
        return this.call("setSelection", anchor, nextHead) === true
    }

    /** Ace's offsets are already global: a block id is its line-start offset,
     * so the block-local write is the same page-realm selection call. */
    setCaretInBlock(block: BlockRef, offset: Offset): boolean {
        if (typeof block !== "number") return false
        if (!(offset >= 0)) return false
        return this.setSelection(block + offset)
    }

    focus(): void {
        this.call("focus")
    }

    reveal(offset: Offset): void {
        this.call("reveal", offset)
    }

    undo(): boolean {
        if (this.call("undo") !== true) return false
        this.versionValue++
        return true
    }

    redo(): boolean {
        if (this.call("redo") !== true) return false
        this.versionValue++
        return true
    }

    /** Ace's undo manager merges synchronously issued deltas into one group
     * until its inform-undo timer runs. `startNewGroup()` is the one-call
     * boundary: open before the sequence and close after it, so the next
     * command does not join. M3 exercises real grouping (3p, dot-repeat). */
    transaction<T>(_label: string, fn: () => T): T {
        this.call("group")
        try {
            return fn()
        } finally {
            this.call("group")
        }
    }

    private readState(): AceState | null {
        const raw = this.call("state")
        if (typeof raw !== "string") return null
        try {
            const data = JSON.parse(raw)
            if (
                typeof data.text !== "string" ||
                typeof data.anchor !== "number" ||
                typeof data.head !== "number" ||
                typeof data.wrapping !== "boolean"
            ) {
                this.invalidate()
                return null
            }
            this.wrapModeValue = data.wrapping
            return {
                text: data.text,
                selection: { anchor: data.anchor, head: data.head },
                wrapping: data.wrapping,
            }
        } catch (_) {
            this.invalidate()
            return null
        }
    }

    /** One page-realm call. Any throw or sentinel null drops this element's
     * cache entry; legitimate `false` results (nothing to undo) do not. */
    private call(
        op: string,
        a?: number,
        b?: number,
        c?: string,
    ): boolean | string | number | null {
        if (!this.element.isConnected || !this.container.isConnected) {
            this.invalidate()
            return null
        }
        const bridge = pageBridge(this.window)
        if (!bridge) {
            this.invalidate()
            return null
        }
        try {
            const result = bridge(this.container, this.element, op, a, b, c)
            if (result === null) this.invalidate()
            return result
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
            return null
        }
        if (!container) return null
        const win = elem.ownerDocument?.defaultView
        if (!win) return null
        const bridge = pageBridge(win)
        if (!bridge) return null

        let probe: boolean | string | number | null = null
        try {
            probe = bridge(container as HTMLElement, elem, "probe")
        } catch (_) {
            return null
        }
        if (probe !== true) return null

        const surface = new AceSurface(elem, container as HTMLElement, win)
        aceSurfaces.set(elem, surface)
        return surface
    },
}
