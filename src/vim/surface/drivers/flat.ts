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
    LineSpan,
    Offset,
    Snapshot,
    SurfaceCapabilities,
    UnitSpan,
} from "../contract"
import { blockAt, lineSpans } from "../textspans"
import { siteKeyOnly } from "../../sites/policies"

interface Selection {
    anchor: Offset
    head: Offset
}

/** One driver-side undo unit is deliberately absent: the browser owns the
 * flat undo stack and the engine resolves a fresh surface per dispatch. */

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

        this.applyLabelLog.push(plan.label ?? "")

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

    /** The browser owns the flat undo stack. No per-surface ledger exists:
     * the engine resolves a fresh surface per dispatch, so the terminal
     * command is both the channel and the grouping the browser recorded. */
    undo(): boolean {
        return this.replayTerminal("undo")
    }

    redo(): boolean {
        return this.replayTerminal("redo")
    }

    private replayTerminal(command: "undo" | "redo"): boolean {
        const done = this.replay(command, 1)
        if (done) this.versionValue++
        return done
    }

    /** Pass-through: the browser already gives each execCommand edit one
     * undo unit. Real multi-apply grouping is modelled by `FakeSurface` and
     * would need a cached surface (or a native transaction channel) before
     * the engine can rely on it. No production command calls this today. */
    transaction<T>(_label: string, fn: () => T): T {
        return fn()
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
