/**
 * The DOM editing surface: a contenteditable host served through `dom.ts`'s
 * proven block model. The driver is the place the lazy-snapshot invariant
 * (C2) finally gets exercised: the caret's block is read eagerly with one
 * O(block) walk, while the whole-editor projection - selection mapping,
 * `text()`, `lines()` and `units()` - memoises over a single `editorText(e)`
 * pass on first access. The engine touches those only where it is
 * whole-document today (search, quote/paren matching), so a block-local
 * motion never pays a whole-editor TreeWalker.
 *
 * Construction is per call, like the flat driver; commands already read the
 * element afresh, so there is nothing to cache or invalidate. `create`
 * declines when the block model cannot read the caret: no selection, a focus
 * outside the editor, or a point the block walk cannot map. That is the
 * fail-closed edge the resolver needs.
 *
 * Selection mapping is whole-editor by necessity (the contract stores
 * offsets): both ends are mapped with `globalOffset`, the same function and
 * price the search lane paid before this driver existed. When the DOM
 * selection has one end outside the editor - or a point `globalOffset`
 * cannot map - that end collapses to the mapped caret position and the other
 * end is reported honestly. The consuming lane owns the decline: search
 * keeps its "both ends inside the editor, else decline" guard before
 * consulting the surface, so outside-selection behaviour stays byte-
 * identical. The surface never pretends an unmappable end is a real position.
 *
 * `apply` is the rich write cascade, unchanged from the DOM lanes it
 * replaces: deletes select the plan range and run `deleteRichSelection`'s
 * page-first channels (synthetic Backspace -> `beforeinput` -> the native
 * command), inserts run `siteInsertText` -> `execCommand("insertText")` ->
 * the accessibility `beforeinput`+DataTransfer channel. A cascade that
 * returns a promise is reported as `settled`, so the engine awaits it exactly
 * as the lanes did through `deletionOutcome`'s sync-or-promise wrapping.
 * `keepChangeCaret`'s post-edit caret shaping is internal here: after an
 * asynchronous delete the range start is restored only when the page left the
 * caret elsewhere, preferring the text node the range started in.
 *
 * `plan.kind` is the per-lane native fallback hint. `linewise` (dd's
 * hard-break line delete) falls back to `execCommand("delete")`; the default
 * replace channel (x, D) falls back to `execCommand("insertText", "", false)`.
 * `block` is the change-line (cc) channel: the lane's own direct native
 * content clear, kept synchronous so the insert-mode handoff after `cc` does
 * not race an asynchronous cascade. dd's whole-block branch stays module-side
 * because its range is a DOM-structural selection shape (block boundaries,
 * unit content end, placeholder handling), not a plain offset range.
 *
 * `undo`/`redo` stay the honest terminal passthrough: the driver owns no undo
 * ledger or grouping, so `history` remains `"none"`. `transaction` is a
 * pass-through for the same reason (each native cascade edit is one undo step
 * under the browser).
 *
 * The write conformance suite gates `apply`; its history group is skipped
 * because this driver delegates history to the page (`history: "none"`).
 *
 * The block-local motion lanes (`vim_motion`, `moveWordStart`, find's
 * operator range) stay on their native BlockPoint channels by the M3b
 * decision: they already work in `{block, offset}` space, and routing them
 * through whole-document offsets would price every motion at a whole-editor
 * pass. `setCaretInBlock` is the contract amendment that lets the one
 * contract-shaped block-local case - find's DOM move - write back without
 * that pass.
 */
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
} from "../contract"
import {
    BlockCaretModel,
    EditorText,
    blockCaret,
    blockPointToDom,
    deleteRichSelection,
    dispatchSyntheticInsert,
    editorText,
    globalOffset,
    globalPointToDom,
} from "../../dom"
import { siteInsertText, siteSettleMs } from "../../sites"
import { revealRange } from "../../reveal"
import { lineSpans } from "../textspans"

interface DomSelection {
    anchor: Offset
    head: Offset
}

interface ComputeCounts {
    text: number
    lines: number
    units: number
}

const domCapabilities: SurfaceCapabilities = {
    substrate: "dom",
    freshness: "always",
    identity: "none",
    // Virtualisation is profile knowledge (M4): the driver cannot tell a
    // complete block set from a window the page chose to render.
    windowed: false,
    // `apply` now writes through the page's native editing commands, but the
    // browser still owns the undo stack: the driver keeps no ledger and
    // `undo`/`redo` remain the terminal passthrough. So no execCommand
    // *history* channel is declared (flat owns one because it records and
    // replays a ledger).
    history: "none",
    selectionDirection: true,
    units: true,
    wrapping: false,
    nativeInput: "element",
}

function isContentEditableHost(elem: HTMLElement): boolean {
    try {
        return elem.isContentEditable === true
    } catch (_) {
        return false
    }
}

function safeEditorText(e: HTMLElement): EditorText | null {
    try {
        return editorText(e)
    } catch (_) {
        return null
    }
}

function isThenable(value: unknown): value is Promise<unknown> {
    return !!value && typeof (value as { then?: unknown }).then === "function"
}

/** The insert cascade the DOM lanes used, driver-internal: a site hook first,
 * then the browser's own command, then the accessibility DataTransfer path
 * for editors that only follow `beforeinput`. Returns a promise when either
 * async channel is involved. */
function insertCascade(e: HTMLElement, text: string): boolean | Promise<boolean> {
    const site = siteInsertText(e, text)
    if (site !== null) return site
    try {
        if (e.ownerDocument.execCommand("insertText", false, text)) return true
    } catch (_) {
        // Fall through to the accessibility channel.
    }
    if (e.isContentEditable && text) return dispatchSyntheticInsert(e, text)
    return false
}

interface DomPoint {
    node: Node
    offset: number
}

class DomSnapshot implements Snapshot {
    readonly version: number
    readonly caretBlock: BlockView
    private readonly element: HTMLElement
    private readonly model: BlockCaretModel
    private readonly anchorNode: Node | null
    private readonly anchorOffset: number
    private readonly collapsed: boolean
    private readonly noteCompute: (kind: keyof ComputeCounts) => void
    private globalValue: EditorText | null | undefined
    private selectionValue: DomSelection | undefined
    private textValue: string | undefined
    private lineValue: LineSpan[] | undefined
    private unitValue: UnitSpan[] | undefined

    constructor(
        version: number,
        element: HTMLElement,
        model: BlockCaretModel,
        noteCompute: (kind: keyof ComputeCounts) => void,
    ) {
        this.version = version
        this.element = element
        this.model = model
        this.noteCompute = noteCompute

        const selection = element.ownerDocument.getSelection()
        this.anchorNode = selection?.anchorNode ?? null
        this.anchorOffset = selection?.anchorOffset ?? 0
        this.collapsed = selection
            ? typeof selection.isCollapsed === "boolean"
                ? selection.isCollapsed
                : selection.anchorNode === selection.focusNode &&
                  selection.anchorOffset === selection.focusOffset
            : true

        // text/caret/id are eager (the O(block) hot path). from/to and the
        // selection mapping share the lazy whole-editor pass below.
        const snapshot = this
        this.caretBlock = {
            id: model.block,
            text: model.text,
            caret: model.textOffset,
            get from(): Offset {
                return snapshot.blockExtent().from
            },
            get to(): Offset {
                return snapshot.blockExtent().to
            },
        }
    }

    get selection(): DomSelection {
        if (this.selectionValue === undefined)
            this.selectionValue = this.mapSelection()
        return this.selectionValue
    }

    text(): string {
        if (this.textValue === undefined) {
            this.noteCompute("text")
            this.textValue = this.global()?.text ?? ""
        }
        return this.textValue
    }

    lines(): LineSpan[] {
        if (this.lineValue === undefined) {
            this.noteCompute("lines")
            this.lineValue = lineSpans(this.text())
        }
        return this.lineValue
    }

    units(): UnitSpan[] {
        if (this.unitValue === undefined) {
            this.noteCompute("units")
            const global = this.global()
            if (!global) {
                this.unitValue = []
            } else {
                const starts = global.blockStarts
                this.unitValue = global.blocks.map((_block, index) => {
                    const from = starts[index]
                    // editorText serialises every block as `text + "\n"`, so
                    // the extent excludes the synthetic break. The last block
                    // ends one unit before the text length for the same reason.
                    const end = index + 1 < starts.length
                        ? starts[index + 1]
                        : global.text.length
                    return { from, to: Math.max(from, end - 1), kind: "block" as const }
                })
            }
        }
        return this.unitValue
    }

    /** One memoised whole-editor pass shared by selection, text, lines, units
     * and the caret block's extent. */
    private global(): EditorText | null {
        if (this.globalValue === undefined)
            this.globalValue = safeEditorText(this.element)
        return this.globalValue
    }

    private blockExtent(): { from: Offset; to: Offset } {
        const global = this.global()
        if (!global) return { from: 0, to: this.model.text.length }
        const index = global.blocks.indexOf(this.model.block)
        if (index < 0) return { from: 0, to: this.model.text.length }
        return {
            from: global.blockStarts[index],
            to: global.blockStarts[index] + this.model.text.length,
        }
    }

    /** Map the DOM selection to whole-editor offsets. The focus is the
     * snapshot's eager block caret; a non-collapsed anchor is mapped through
     * `globalOffset`. An anchor outside the editor - or one the block model
     * cannot map - collapses to the caret rather than inventing a position. */
    private mapSelection(): DomSelection {
        const global = this.global()
        if (!global) return { anchor: 0, head: 0 }
        const index = global.blocks.indexOf(this.model.block)
        const head = index >= 0
            ? global.blockStarts[index] + this.model.textOffset
            : this.model.textOffset
        let anchor = head
        if (!this.collapsed && this.anchorNode) {
            const mapped = this.offsetOf(global, this.anchorNode, this.anchorOffset)
            if (mapped !== null) anchor = mapped
        }
        return { anchor, head }
    }

    private offsetOf(
        global: EditorText,
        node: Node,
        offset: number,
    ): Offset | null {
        try {
            if (!this.element.contains(node)) return null
            return globalOffset(this.element, global, node, offset)
        } catch (_) {
            return null
        }
    }
}

/** The DOM surface for one contenteditable host. */
export class DomSurface implements EditingSurface {
    readonly id = "dom-surface"
    readonly capabilities = domCapabilities

    private readonly element: HTMLElement
    /** The caret model read when the surface was resolved. It is only a
     * fallback for a snapshot taken after the page moved the selection out
     * from under a synchronous command; the normal path re-reads. */
    private readonly initialCaret: BlockCaretModel
    private versionValue = 0
    private focusedValue = false
    private readonly revealLog: Offset[] = []
    private readonly applyLabelLog: string[] = []
    private readonly computeCounts: ComputeCounts = {
        text: 0,
        lines: 0,
        units: 0,
    }

    constructor(element: HTMLElement, initialCaret: BlockCaretModel) {
        this.element = element
        this.initialCaret = initialCaret
    }

    snapshot(): Snapshot {
        let model: BlockCaretModel | null = null
        try {
            model = blockCaret(this.element)
        } catch (_) {
            model = null
        }
        return new DomSnapshot(
            this.versionValue,
            this.element,
            model ?? this.initialCaret,
            (kind) => {
                this.computeCounts[kind]++
            },
        )
    }

    /** One engine edit through the page's own channels. The plan range is
     * mapped over the memoised whole-editor projection, then:
     * - `text === ""` deletes through `deleteRichSelection` (page-first
     *   Backspace -> beforeinput -> native), with the native fallback chosen
     *   by `plan.kind`;
     * - `kind === "block"` clears the selected content with the lane's
     *   direct native command, synchronously (cc's insert-mode handoff);
     * - otherwise the insert cascade runs over the selected range.
     * The `select` from the plan lands after the edit, carrying
     * `keepChangeCaret`'s rules for an asynchronous delete. */
    apply(plan: EditPlan, expect?: number): ApplyResult {
        if (expect !== undefined && expect !== this.versionValue) {
            return { applied: false, reason: "stale" }
        }
        const global = safeEditorText(this.element)
        if (!global) return { applied: false, reason: "unsupported" }
        const length = global.text.length
        if (!(plan.from >= 0 && plan.from <= plan.to && plan.to <= length)) {
            return { applied: false, reason: "rejected" }
        }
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
        ) {
            return { applied: false, reason: "rejected" }
        }

        let start: [Node, number]
        let end: [Node, number]
        try {
            start = globalPointToDom(global, plan.from)
            end = globalPointToDom(global, plan.to)
        } catch (_) {
            return { applied: false, reason: "rejected" }
        }
        const [startNode, startOffset] = start
        const [endNode, endOffset] = end
        if (
            !startNode ||
            !endNode ||
            !this.element.contains(startNode) ||
            !this.element.contains(endNode)
        )
            return { applied: false, reason: "rejected" }
        const selection = this.element.ownerDocument.getSelection()
        if (!selection) return { applied: false, reason: "rejected" }
        try {
            selection.setBaseAndExtent(
                startNode,
                startOffset,
                endNode,
                endOffset,
            )
        } catch (_) {
            return { applied: false, reason: "rejected" }
        }

        // The text node the change starts in: keepChangeCaret prefers it when
        // it restores the caret, because a block offset can be ambiguous at
        // an inline boundary.
        const preferred: DomPoint = { node: startNode, offset: startOffset }

        if (plan.text === "") {
            if (plan.kind === "block") {
                // cc clears the line's content with the lane's own direct
                // native command. It stays synchronous: insert mode starts on
                // the command's result, and an async cascade would race the
                // replacement text - operator's cc branch is a recorded
                // native channel with synchronous expectations.
                let done = false
                try {
                    done = this.element.ownerDocument.execCommand(
                        "insertText",
                        false,
                        "",
                    )
                } catch (_) {
                    done = false
                }
                if (!done) return { applied: false, reason: "rejected" }
                this.versionValue++
                this.applyLabelLog.push(plan.label ?? "")
                this.setSelection(select.anchor, head)
                return { applied: true, version: this.versionValue }
            }
            const deletion = deleteRichSelection(
                this.element,
                () => this.nativeDelete(plan.kind),
                siteSettleMs(this.element),
            )
            const settled = deletion.then(() => new Promise<void>((resolve) => {
                // keepChangeCaret waited one task for the page to re-render,
                // then restored only if the page left the caret elsewhere.
                // The wait is part of `settled`, so the engine and tests see
                // the final caret and no timer outlives the cascade.
                setTimeout(() => {
                    this.restoreSelection(select, preferred)
                    resolve()
                }, 0)
            }))
            this.versionValue++
            this.applyLabelLog.push(plan.label ?? "")
            return { applied: true, version: this.versionValue, settled }
        }

        let insertion: boolean | Promise<boolean>
        try {
            insertion = insertCascade(this.element, plan.text)
        } catch (_) {
            return { applied: false, reason: "rejected" }
        }
        if (isThenable(insertion)) {
            this.versionValue++
            this.applyLabelLog.push(plan.label ?? "")
            const settled = insertion.then(() => {
                this.setSelection(select.anchor, head)
            })
            return { applied: true, version: this.versionValue, settled }
        }
        if (!insertion) return { applied: false, reason: "rejected" }
        this.versionValue++
        this.applyLabelLog.push(plan.label ?? "")
        this.setSelection(select.anchor, head)
        return { applied: true, version: this.versionValue }
    }

    /** The native fallback for a rich delete. `linewise` is dd's hard-break
     * line: its lane fell back to the browser's delete command, not to an
     * empty insert. Every other offset-range delete uses the empty insert the
     * x/D lanes used. */
    private nativeDelete(kind: EditPlan["kind"]): boolean {
        try {
            if (kind === "linewise")
                return this.element.ownerDocument.execCommand("delete")
            return this.element.ownerDocument.execCommand("insertText", false, "")
        } catch (_) {
            return false
        }
    }

    /** keepChangeCaret, driver-internal: put a collapsed caret back at the
     * change start only when the page left it elsewhere. A non-collapsed
     * select is always written. The preferred text node wins while it is
     * still connected, exactly as the visual lane's helper did - it is
     * checked before the "already at this block offset" shortcut because the
     * page may have landed on a different node at the same offset. */
    private restoreSelection(
        select: { anchor: Offset; head?: Offset },
        preferred?: DomPoint,
    ): void {
        if (!this.element.isConnected) return
        const head = select.head ?? select.anchor
        const global = safeEditorText(this.element)
        if (!global) return
        if (head !== select.anchor) {
            this.setSelection(select.anchor, head)
            return
        }
        if (
            preferred &&
            preferred.node.isConnected &&
            preferred.node.nodeType === Node.TEXT_NODE &&
            this.element.contains(preferred.node)
        ) {
            const node = preferred.node as Text
            const offset = Math.max(
                0,
                Math.min(preferred.offset, node.length),
            )
            const selection = this.element.ownerDocument.getSelection()
            selection?.setBaseAndExtent(node, offset, node, offset)
            return
        }
        let caret: BlockCaretModel | null = null
        try {
            caret = blockCaret(this.element)
        } catch (_) {
            caret = null
        }
        if (caret) {
            let mapped: number | null = null
            try {
                mapped = globalOffset(
                    this.element,
                    global,
                    caret.focusNode,
                    caret.focusOffset,
                )
            } catch (_) {
                mapped = null
            }
            if (mapped === select.anchor) return
        }
        this.setSelection(select.anchor, head)
    }

    setSelection(anchor: Offset, head?: Offset): boolean {
        const global = safeEditorText(this.element)
        if (!global) return false
        const nextHead = head ?? anchor
        const length = global.text.length
        if (!(anchor >= 0 && anchor <= length && nextHead >= 0 && nextHead <= length))
            return false
        try {
            const [anchorNode, anchorOffset] = globalPointToDom(global, anchor)
            const [headNode, headOffset] = globalPointToDom(global, nextHead)
            if (!anchorNode || !headNode) return false
            if (!this.element.contains(anchorNode) || !this.element.contains(headNode))
                return false
            const selection = this.element.ownerDocument.getSelection()
            if (!selection) return false
            selection.setBaseAndExtent(
                anchorNode,
                anchorOffset,
                headNode,
                headOffset,
            )
            return true
        } catch (_) {
            return false
        }
    }

    /** The block-local hot path: one O(block) read and one selection write,
     * with no whole-editor pass. The id is the block element the snapshot
     * reported; anything else declines. */
    setCaretInBlock(block: BlockRef, offset: Offset): boolean {
        if (!block || typeof block !== "object") return false
        if ((block as Node).nodeType !== 1) return false
        const target = block as HTMLElement
        if (!this.element.contains(target)) return false
        if (!(offset >= 0)) return false
        try {
            const [node, domOffset] = blockPointToDom(target, offset)
            if (!node || !this.element.contains(node)) return false
            const selection = this.element.ownerDocument.getSelection()
            if (!selection) return false
            selection.setBaseAndExtent(node, domOffset, node, domOffset)
            return true
        } catch (_) {
            return false
        }
    }

    focus(): void {
        this.focusedValue = true
        this.element.focus()
    }

    /** Best-effort whole-document reveal: map the offset through the same
     * memoised projection the contract uses and hand the collapsed range to
     * `reveal.ts`. The migrated lanes keep their exact module-side
     * `revealCaret`/`revealSelection` calls, so this is only a fallback for
     * future contract consumers. */
    reveal(offset: Offset): void {
        this.revealLog.push(offset)
        const global = safeEditorText(this.element)
        if (!global) return
        try {
            const clamped = Math.max(0, Math.min(offset, global.text.length))
            const [node, domOffset] = globalPointToDom(global, clamped)
            if (!node) return
            const range = this.element.ownerDocument.createRange()
            range.setStart(node, domOffset)
            range.collapse(true)
            revealRange(this.element, range)
        } catch (_) {
            // A layout-free test realm has no geometry; the module-side
            // reveal calls remain the authoritative path.
        }
    }

    undo(): boolean {
        // The browser owns the undo stack. The driver keeps no ledger and
        // declares `history: "none"`; the terminal step is the native command
        // the untouched history lane used before this driver existed.
        try {
            return this.element.ownerDocument.execCommand("undo")
        } catch (_) {
            return false
        }
    }

    redo(): boolean {
        try {
            return this.element.ownerDocument.execCommand("redo")
        } catch (_) {
            return false
        }
    }

    /** No grouping: each native cascade edit is one browser undo step, as on
     * the flat substrate. The migrated lanes use no grouping mechanism today
     * (counted `dd`/`3p` still go through the visual/multi-line machinery). */
    transaction<T>(_label: string, fn: () => T): T {
        return fn()
    }
}

/** The driver for contenteditable hosts. `matches` is the structural test;
 * `create` proves the block model can read the caret. */
export const domDriver = {
    id: "dom",
    substrate: "dom" as const,

    matches(elem: HTMLElement): boolean {
        return isContentEditableHost(elem)
    },

    create(elem: HTMLElement): EditingSurface | null {
        return domSurfaceFor(elem)
    },
}

/** The DOM surface for `elem`, or null when it is not a contenteditable host
 * or its caret cannot be read through the block model. */
export function domSurfaceFor(
    elem: HTMLElement | null | undefined,
): DomSurface | null {
    if (!elem) return null
    if (!isContentEditableHost(elem)) return null
    let model: BlockCaretModel | null = null
    try {
        model = blockCaret(elem)
    } catch (_) {
        return null
    }
    if (!model) return null
    return new DomSurface(elem, model)
}

/** Test-only instrumentation for DomSurface, shaped like the other probes.
 * The driver owns no undo ledger, so `undoSteps` stays zero; apply labels are
 * recorded for the write conformance's label check. */
export class DomSurfaceProbe {
    constructor(private readonly surface: DomSurface) {}

    version(): number {
        return this.state().versionValue
    }

    undoSteps(): number {
        return 0
    }

    /** Replace the editable content directly, as a page mutation would, and
     * leave the caret at the new content's start. Snapshots taken earlier
     * keep their captured text and caret. */
    externalMutate(text: string): void {
        const state = this.state()
        const doc = state.element.ownerDocument
        const block = doc.createElement("p")
        block.textContent = text
        state.element.replaceChildren(block)
        state.versionValue++
        const range = doc.createRange()
        range.setStart(block, 0)
        range.collapse(true)
        const selection = doc.getSelection()
        if (!selection) return
        selection.removeAllRanges()
        selection.addRange(range)
    }

    nativeKeys(): { key: string }[] {
        return []
    }

    focused(): boolean {
        return this.state().focusedValue
    }

    reveals(): Offset[] {
        return [...this.state().revealLog]
    }

    applyLabels(): string[] {
        return [...this.state().applyLabelLog]
    }

    computeCounts(): ComputeCounts {
        return { ...this.state().computeCounts }
    }

    private state(): DomSurfaceState {
        return this.surface as unknown as DomSurfaceState
    }
}

/** The private shape DomSurfaceProbe reads. Kept next to the probe so the
 * surface itself exposes no test hooks on its public type. */
interface DomSurfaceState {
    element: HTMLElement
    versionValue: number
    focusedValue: boolean
    revealLog: Offset[]
    applyLabelLog: string[]
    computeCounts: ComputeCounts
}
