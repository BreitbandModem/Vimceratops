/**
 * In-memory EditingSurface for tests: a string plus a selection and an undo
 * stack, with no DOM and no editor. It is deliberately exact about UTF-16
 * offsets, versions and shipped snapshots, so the conformance suite can use
 * it as the executable spec of the engine core.
 *
 * FakeSurfaceProbe carries the test-only instrumentation (failure injection,
 * async settle, external mutations, recorded side effects) without widening
 * the EditingSurface contract.
 */
import {
    ApplyFailureReason,
    ApplyResult,
    BlockView,
    EditPlan,
    EditingSurface,
    KeySpec,
    LineSpan,
    Offset,
    Snapshot,
    SurfaceCapabilities,
    UnitSpan,
} from "../contract"

interface FakeSelection {
    anchor: Offset
    head: Offset
}

export interface FakeSurfaceOptions {
    id?: string
    /** Initial document text; defaults to the empty document. */
    text?: string
    /** Initial selection; defaults to a collapsed caret at offset 0. */
    selection?: { anchor: Offset; head?: Offset }
    /** Overrides merged over the flat/fresh defaults. */
    capabilities?: Partial<SurfaceCapabilities>
    /** Fixed structural units returned by every snapshot. Useful for
     * Notion-shaped multi-root blocks that overlap logical lines. */
    units?: UnitSpan[]
}

interface EditorState {
    text: string
    selection: FakeSelection
}

interface HistoryStep {
    before: EditorState
    after: EditorState
    label: string
}

export interface SurfaceComputeCounts {
    text: number
    lines: number
    units: number
}

const defaultCapabilities: SurfaceCapabilities = {
    substrate: "flat",
    freshness: "always",
    identity: "none",
    windowed: false,
    history: "editor",
    selectionDirection: true,
    units: true,
    wrapping: false,
    nativeInput: "element",
}

/** The logical line containing `offset`. A block is one logical line on the
 * fake; `to` excludes the hard break, as in LineSpan. */
function blockAt(text: string, offset: Offset): BlockView {
    const head = Math.max(0, Math.min(offset, text.length))
    const from = head === 0 ? 0 : text.lastIndexOf("\n", head - 1) + 1
    const newline = text.indexOf("\n", head)
    const to = newline < 0 ? text.length : newline
    return { text: text.slice(from, to), caret: head - from, from, to }
}

/** Split on "\n" exactly. `next` is the offset just after the line's break,
 * so adjacent lines meet there and the final line ends at the text length. */
function lineSpans(text: string): LineSpan[] {
    const spans: LineSpan[] = []
    let from = 0
    for (;;) {
        const newline = text.indexOf("\n", from)
        if (newline < 0) {
            spans.push({ from, to: text.length, next: text.length })
            return spans
        }
        spans.push({ from, to: newline, next: newline + 1 })
        from = newline + 1
    }
}

class FakeSnapshot implements Snapshot {
    readonly version: number
    readonly selection: FakeSelection
    readonly caretBlock: BlockView
    private readonly source: string
    private readonly customUnits?: UnitSpan[]
    private readonly noteCompute: (kind: keyof SurfaceComputeCounts) => void
    private textValue: string | undefined
    private lineValue: LineSpan[] | undefined
    private unitValue: UnitSpan[] | undefined

    constructor(
        version: number,
        source: string,
        selection: FakeSelection,
        customUnits: UnitSpan[] | undefined,
        noteCompute: (kind: keyof SurfaceComputeCounts) => void,
    ) {
        this.version = version
        this.source = source
        this.selection = { anchor: selection.anchor, head: selection.head }
        this.customUnits = customUnits?.map((unit) => ({ ...unit }))
        this.noteCompute = noteCompute
        this.caretBlock = blockAt(source, selection.head)
    }

    text(): string {
        if (this.textValue === undefined) {
            this.noteCompute("text")
            this.textValue = this.source
        }
        return this.textValue
    }

    lines(): LineSpan[] {
        if (this.lineValue === undefined) {
            this.noteCompute("lines")
            this.lineValue = lineSpans(this.source)
        }
        return this.lineValue
    }

    units(): UnitSpan[] {
        if (this.unitValue === undefined) {
            this.noteCompute("units")
            this.unitValue = this.customUnits
                ? this.customUnits.map((unit) => ({ ...unit }))
                : lineSpans(this.source).map((line) => ({
                      from: line.from,
                      to: line.to,
                      kind: "block" as const,
                  }))
        }
        return this.unitValue
    }
}

export class FakeSurface implements EditingSurface {
    readonly id: string
    readonly capabilities: SurfaceCapabilities

    private textValue: string
    private selectionValue: FakeSelection
    private versionValue = 0
    private readonly customUnits?: UnitSpan[]
    private undoStack: HistoryStep[] = []
    private redoStack: HistoryStep[] = []
    private asyncSettle = false
    private pendingFailure: ApplyFailureReason | null = null
    private transactionDepth = 0
    private transactionStart: EditorState | null = null
    private transactionLabel: string | null = null
    private readonly nativeKeyLog: KeySpec[] = []
    private focusedValue = false
    private readonly revealLog: Offset[] = []
    private readonly applyLabelLog: string[] = []
    private readonly computeCounts: SurfaceComputeCounts = {
        text: 0,
        lines: 0,
        units: 0,
    }

    constructor(options: FakeSurfaceOptions = {}) {
        this.id = options.id ?? "fake-surface"
        this.textValue = options.text ?? ""
        this.selectionValue = {
            anchor: options.selection?.anchor ?? 0,
            head: options.selection?.head ?? options.selection?.anchor ?? 0,
        }
        this.customUnits = options.units?.map((unit) => ({ ...unit }))
        this.capabilities = {
            ...defaultCapabilities,
            ...options.capabilities,
        }
    }

    snapshot(): Snapshot {
        return new FakeSnapshot(
            this.versionValue,
            this.textValue,
            this.selectionValue,
            this.customUnits,
            (kind) => {
                this.computeCounts[kind]++
            },
        )
    }

    /** Splice, bump the version and record one undo step (or join the open
     * transaction). A missing plan.select collapses the caret at plan.from;
     * select offsets are validated against the new text, so an out-of-range
     * selection rejects the whole plan before anything changes. */
    apply(plan: EditPlan, expect?: number): ApplyResult {
        if (expect !== undefined && expect !== this.versionValue) {
            return { applied: false, reason: "stale" }
        }
        if (this.pendingFailure !== null) {
            const reason = this.pendingFailure
            this.pendingFailure = null
            return { applied: false, reason }
        }
        const length = this.textValue.length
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

        const before = this.captureState()
        this.textValue =
            this.textValue.slice(0, plan.from) +
            plan.text +
            this.textValue.slice(plan.to)
        this.versionValue++
        this.selectionValue = { anchor: select.anchor, head }

        const label =
            this.transactionDepth > 0
                ? this.transactionLabel ?? ""
                : plan.label ?? ""
        this.applyLabelLog.push(label)
        if (this.transactionDepth === 0) {
            this.undoStack.push({
                before,
                after: this.captureState(),
                label,
            })
            this.redoStack = []
        }

        if (this.asyncSettle) {
            return {
                applied: true,
                version: this.versionValue,
                settled: new Promise<void>((resolve) => {
                    setTimeout(resolve, 0)
                }),
            }
        }
        return { applied: true, version: this.versionValue }
    }

    setSelection(anchor: Offset, head?: Offset): boolean {
        const nextHead = head ?? anchor
        const length = this.textValue.length
        if (
            !(
                anchor >= 0 &&
                anchor <= length &&
                nextHead >= 0 &&
                nextHead <= length
            )
        ) {
            return false
        }
        this.selectionValue = { anchor, head: nextHead }
        return true
    }

    focus(): void {
        this.focusedValue = true
    }

    reveal(offset: Offset): void {
        this.revealLog.push(offset)
    }

    undo(): boolean {
        const step = this.undoStack.pop()
        if (!step) return false
        this.restore(step.before)
        this.redoStack.push(step)
        return true
    }

    redo(): boolean {
        const step = this.redoStack.pop()
        if (!step) return false
        this.restore(step.after)
        this.undoStack.push(step)
        return true
    }

    transaction<T>(label: string, fn: () => T): T {
        const outermost = this.transactionDepth === 0
        if (outermost) {
            this.transactionStart = this.captureState()
            this.transactionLabel = label
        }
        this.transactionDepth++
        try {
            return fn()
        } finally {
            this.transactionDepth--
            if (outermost) {
                const start = this.transactionStart
                this.transactionStart = null
                this.transactionLabel = null
                if (start && this.stateChanged(start)) {
                    this.undoStack.push({
                        before: start,
                        after: this.captureState(),
                        label,
                    })
                    this.redoStack = []
                }
            }
        }
    }

    nativeKey(spec: KeySpec): boolean {
        this.nativeKeyLog.push({ ...spec })
        return true
    }

    private captureState(): EditorState {
        return {
            text: this.textValue,
            selection: { ...this.selectionValue },
        }
    }

    private restore(state: EditorState): void {
        this.textValue = state.text
        this.selectionValue = { ...state.selection }
        this.versionValue++
    }

    private stateChanged(before: EditorState): boolean {
        return (
            before.text !== this.textValue ||
            before.selection.anchor !== this.selectionValue.anchor ||
            before.selection.head !== this.selectionValue.head
        )
    }
}

/** Test-only instrumentation for FakeSurface. The conformance suite talks to
 * this interface only; the fake-specific suite may use computeCounts(). */
export class FakeSurfaceProbe {
    constructor(private readonly surface: FakeSurface) {}

    version(): number {
        return this.state().versionValue
    }

    undoSteps(): number {
        return this.state().undoStack.length
    }

    failNextApply(reason: ApplyFailureReason): void {
        this.state().pendingFailure = reason
    }

    setAsyncSettle(enabled: boolean): void {
        this.state().asyncSettle = enabled
    }

    /** Replace the text without an EditPlan, as a page mutation would. The
     * version bumps (outstanding snapshots stay stale) and the selection is
     * clamped to the new length; history is left alone. */
    externalMutate(text: string): void {
        const state = this.state()
        state.textValue = text
        state.versionValue++
        const length = text.length
        state.selectionValue = {
            anchor: Math.max(0, Math.min(state.selectionValue.anchor, length)),
            head: Math.max(0, Math.min(state.selectionValue.head, length)),
        }
    }

    nativeKeys(): KeySpec[] {
        return this.state().nativeKeyLog.map((spec) => ({ ...spec }))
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

    computeCounts(): SurfaceComputeCounts {
        return { ...this.state().computeCounts }
    }

    private state(): FakeSurfaceState {
        return this.surface as unknown as FakeSurfaceState
    }
}

/** The private shape FakeSurfaceProbe reads. Kept next to the probe so the
 * surface itself exposes no test hooks on its public type. */
interface FakeSurfaceState {
    versionValue: number
    undoStack: HistoryStep[]
    asyncSettle: boolean
    pendingFailure: ApplyFailureReason | null
    textValue: string
    selectionValue: FakeSelection
    nativeKeyLog: KeySpec[]
    focusedValue: boolean
    revealLog: Offset[]
    applyLabelLog: string[]
    computeCounts: SurfaceComputeCounts
}
