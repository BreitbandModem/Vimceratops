/**
 * The flat editing surface: an `input` or `textarea` value plus its
 * selection. Offsets are UTF-16 code units, so the engine's text model maps
 * straight onto `selectionStart`/`selectionEnd` and `setSelectionRange`.
 *
 * Construction is per call. The engine's commands read the element afresh
 * every time today, so the driver adds no cache to invalidate. Two classes of
 * element are refused:
 *
 * - a key-only site profile (Docs' accessibility mirror): its DOM text is a
 *   window, not the document, and only the page's own keys move the caret;
 * - a textarea inside a recognised code-editor shell (`.ace_editor`): it is
 *   an input mirror by construction, not a document. The flat substrate is
 *   whole-document by definition, so serving the window would be a capability
 *   lie - the same honesty `windowed: true` encodes for surfaces that *can*
 *   serve a mirror. When a model driver cannot reach the editor, declining
 *   is the only safe answer: a mirror write would be resynced away and the
 *   read would be silently wrong. This list is expected to grow as further
 *   code-editor drivers land (CM6).
 *
 * `snapshot()` retypes inputs whose type has no selection API (email, number,
 * ...) for the duration of the read, which is the old `applyToElem` contract
 * absorbed into the driver. A snapshot captures its text and selection, so it
 * stays correct after later element writes.
 */
import { applyToElem, isTextInput } from "../../../editor_utils"
import {
    ApplyResult,
    BlockRef,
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
import { blockAt, lineSpans } from "../textspans"
import { siteKeyOnly } from "../../sites"

interface Selection {
    anchor: Offset
    head: Offset
}

/** One driver-side undo unit. `applies` is the number of native execCommand
 * edits the unit spans (more than one inside a transaction). `before`/`after`
 * are the selections the engine saw around the unit: browser undo selection
 * shaping is not observable from here, so the ledger carries them. */
interface LedgerUnit {
    label: string
    applies: number
    before: Selection
    after: Selection
}

const flatCapabilities: SurfaceCapabilities = {
    substrate: "flat",
    freshness: "always",
    identity: "none",
    windowed: false,
    history: "execCommand",
    selectionDirection: true,
    units: true,
    wrapping: false,
    nativeInput: "element",
}

/** True for a textarea that is an input mirror inside a code-editor shell.
 * Such a mirror is never a whole document, so the flat substrate must not
 * serve it when the real model driver cannot be reached. */
export function isCodeEditorMirror(elem: HTMLElement): boolean {
    try {
        return !!elem.closest(".ace_editor")
    } catch (_) {
        return false
    }
}

/** The flat driver for `elem`, or null when the element is not an
 * input/textarea, is owned by a key-only profile, or is a code-editor input
 * mirror (see the header). */
export function flatSurfaceFor(
    elem: HTMLElement | null | undefined,
): FlatSurface | null {
    if (!isTextInput(elem)) return null
    if (siteKeyOnly(elem)) return null
    if (isCodeEditorMirror(elem)) return null
    return new FlatSurface(elem)
}

class FlatSnapshot implements Snapshot {
    readonly version: number
    readonly selection: Selection
    readonly caretBlock: BlockView
    private readonly source: string
    private readonly noteCompute: (kind: keyof ComputeCounts) => void
    private textValue: string | undefined
    private lineValue: LineSpan[] | undefined
    private unitValue: UnitSpan[] | undefined

    constructor(
        version: number,
        source: string,
        selection: Selection,
        noteCompute: (kind: keyof ComputeCounts) => void,
    ) {
        this.version = version
        this.source = source
        this.selection = { anchor: selection.anchor, head: selection.head }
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
            this.unitValue = lineSpans(this.source).map((line) => ({
                from: line.from,
                to: line.to,
                kind: "block" as const,
            }))
        }
        return this.unitValue
    }
}

interface ComputeCounts {
    text: number
    lines: number
    units: number
}

export class FlatSurface implements EditingSurface {
    readonly id = "flat-surface"
    readonly capabilities = flatCapabilities

    private readonly element: HTMLInputElement | HTMLTextAreaElement
    private versionValue = 0
    private readonly ledger: LedgerUnit[] = []
    private redoLedger: LedgerUnit[] = []
    private transactionDepth = 0
    private transactionLabel: string | null = null
    private transactionApplies = 0
    private transactionBefore: Selection | null = null
    private transactionAfter: Selection | null = null
    private readonly nativeKeyLog: KeySpec[] = []
    private focusedValue = false
    private readonly revealLog: Offset[] = []
    private readonly applyLabelLog: string[] = []
    private readonly computeCounts: ComputeCounts = {
        text: 0,
        lines: 0,
        units: 0,
    }

    constructor(element: HTMLInputElement | HTMLTextAreaElement) {
        this.element = element
    }

    snapshot(): Snapshot {
        let text = ""
        let selection: Selection = { anchor: 0, head: 0 }
        applyToElem(this.element, (input: HTMLInputElement | HTMLTextAreaElement) => {
            text = input.value
            const start = input.selectionStart ?? 0
            const end = input.selectionEnd ?? 0
            selection = input.selectionDirection === "backward"
                ? { anchor: end, head: start }
                : { anchor: start, head: end }
        })
        return new FlatSnapshot(
            this.versionValue,
            text,
            selection,
            (kind) => {
                this.computeCounts[kind]++
            },
        )
    }

    /** Replace `[plan.from, plan.to)` through the browser's own editing
     * command so the page's undo stack and input plumbing see a normal edit.
     * When execCommand is unavailable or declines, splice the value and fire
     * an `input` event so pages observing the field still notice. */
    apply(plan: EditPlan, expect?: number): ApplyResult {
        if (expect !== undefined && expect !== this.versionValue) {
            return { applied: false, reason: "stale" }
        }
        const length = this.element.value.length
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

        const doc = this.element.ownerDocument
        const before = this.readSelection()
        applyToElem(this.element, (input: HTMLInputElement | HTMLTextAreaElement) => {
            input.setSelectionRange(plan.from, plan.to)
            let executed = false
            try {
                executed = doc.execCommand("insertText", false, plan.text)
            } catch (_) {
                executed = false
            }
            if (!executed) {
                input.value =
                    input.value.slice(0, plan.from) +
                    plan.text +
                    input.value.slice(plan.to)
                const event = doc.createEvent("Event")
                event.initEvent("input", true, true)
                input.dispatchEvent(event)
            }
        })

        this.versionValue++
        this.setSelection(select.anchor, head)

        const label =
            this.transactionDepth > 0
                ? this.transactionLabel ?? ""
                : plan.label ?? ""
        const after = { anchor: select.anchor, head }
        this.applyLabelLog.push(label)
        if (this.transactionDepth > 0) {
            this.transactionApplies++
            this.transactionAfter = after
        } else {
            this.ledger.push({ label, applies: 1, before, after })
            this.redoLedger = []
        }

        return { applied: true, version: this.versionValue }
    }

    setSelection(anchor: Offset, head?: Offset): boolean {
        const nextHead = head ?? anchor
        return applyToElem(this.element, (input: HTMLInputElement | HTMLTextAreaElement) => {
            const length = input.value.length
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
            // selectionStart/selectionEnd are the ordered ends; direction
            // names the active one, mirroring caret.ts.
            input.setSelectionRange(
                Math.min(anchor, nextHead),
                Math.max(anchor, nextHead),
                nextHead < anchor ? "backward" : "forward",
            )
            return true
        })
    }

    /** A block id is the line's start offset. The flat substrate's offsets are
     * already global, so this is a `setSelection` delegation after proving
     * the id still names a line start. */
    setCaretInBlock(block: BlockRef, offset: Offset): boolean {
        if (typeof block !== "number") return false
        if (!(offset >= 0)) return false
        const line = blockAt(this.element.value, block)
        if (line.from !== block || offset > line.to - line.from) return false
        return this.setSelection(block + offset)
    }

    focus(): void {
        this.focusedValue = true
        this.element.focus()
    }

    /** M1 approximation: the flat substrate has no per-offset geometry of
     * its own, so ask the element to keep itself visible. */
    reveal(offset: Offset): void {
        this.revealLog.push(offset)
        try {
            this.element.scrollIntoView({ block: "nearest" })
        } catch (_) {
            // Layout-free test realms have no scrollIntoView.
        }
    }

    undo(): boolean {
        const unit = this.ledger.pop()
        if (!unit) return this.replayTerminal("undo")
        if (!this.replay("undo", unit.applies)) {
            this.ledger.push(unit)
            return false
        }
        this.versionValue++
        this.setSelection(unit.before.anchor, unit.before.head)
        this.redoLedger.push(unit)
        return true
    }

    redo(): boolean {
        const unit = this.redoLedger.pop()
        if (!unit) return this.replayTerminal("redo")
        if (!this.replay("redo", unit.applies)) {
            this.redoLedger.push(unit)
            return false
        }
        this.versionValue++
        this.setSelection(unit.after.anchor, unit.after.head)
        this.ledger.push(unit)
        return true
    }

    /** The browser owns the flat undo stack across commands, and the engine
     * resolves a fresh surface per command. With no ledger unit for this
     * instance, the terminal command itself is both the channel and the
     * grouping the browser already recorded. */
    private replayTerminal(command: "undo" | "redo"): boolean {
        const done = this.replay(command, 1)
        if (done) this.versionValue++
        return done
    }

    /** No extra native call: the browser already gives each execCommand edit
     * one undo unit. The ledger records how many units a transaction spans so
     * undo()/redo() replay the whole group; real undo shaping is asserted in
     * the e2e suite, not here. */
    transaction<T>(label: string, fn: () => T): T {
        const outermost = this.transactionDepth === 0
        if (outermost) {
            this.transactionLabel = label
            this.transactionApplies = 0
            this.transactionBefore = this.readSelection()
            this.transactionAfter = null
        }
        this.transactionDepth++
        try {
            return fn()
        } finally {
            this.transactionDepth--
            if (outermost) {
                if (this.transactionApplies > 0) {
                    const before = this.transactionBefore ?? { anchor: 0, head: 0 }
                    const after = this.transactionAfter ?? before
                    this.ledger.push({
                        label,
                        applies: this.transactionApplies,
                        before,
                        after,
                    })
                    this.redoLedger = []
                }
                this.transactionLabel = null
                this.transactionApplies = 0
                this.transactionBefore = null
                this.transactionAfter = null
            }
        }
    }

    nativeKey(spec: KeySpec): boolean {
        this.nativeKeyLog.push({ ...spec })
        return true
    }

    private readSelection(): Selection {
        let selection: Selection = { anchor: 0, head: 0 }
        applyToElem(this.element, (input: HTMLInputElement | HTMLTextAreaElement) => {
            const start = input.selectionStart ?? 0
            const end = input.selectionEnd ?? 0
            selection = input.selectionDirection === "backward"
                ? { anchor: end, head: start }
                : { anchor: start, head: end }
        })
        return selection
    }

    private replay(command: "undo" | "redo", times: number): boolean {
        const doc = this.element.ownerDocument
        let ok = false
        for (let i = 0; i < times; i++) {
            const done = applyToElem(this.element, () => {
                try {
                    return doc.execCommand(command, false)
                } catch (_) {
                    return false
                }
            })
            if (done) ok = true
        }
        return ok
    }
}

/** Test-only instrumentation for FlatSurface, shaped like FakeSurfaceProbe.
 * Failure injection and async settle are deliberately absent: this driver
 * cannot honestly simulate them. */
export class FlatSurfaceProbe {
    constructor(private readonly surface: FlatSurface) {}

    version(): number {
        return this.state().versionValue
    }

    undoSteps(): number {
        return this.state().ledger.length
    }

    /** Replace the value without an EditPlan, as a page mutation would. The
     * version bumps, invalidating outstanding snapshots. */
    externalMutate(text: string): void {
        const state = this.state()
        state.element.value = text
        state.versionValue++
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

    computeCounts(): ComputeCounts {
        return { ...this.state().computeCounts }
    }

    private state(): FlatSurfaceState {
        return this.surface as unknown as FlatSurfaceState
    }
}

/** The private shape FlatSurfaceProbe reads. Kept next to the probe so the
 * surface itself exposes no test hooks on its public type. */
interface FlatSurfaceState {
    element: HTMLInputElement | HTMLTextAreaElement
    versionValue: number
    ledger: LedgerUnit[]
    transactionLabel: string | null
    transactionApplies: number
    nativeKeyLog: KeySpec[]
    focusedValue: boolean
    revealLog: Offset[]
    applyLabelLog: string[]
    computeCounts: ComputeCounts
}
