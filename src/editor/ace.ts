/**
 * The Ace adapter: Ace's session and selection through the page-realm bridge,
 * projected into the shared `LineEditor`.
 *
 * `AceSurface` (the old contract) already owns the bridge, the identity probe
 * and the fail-closed cache. This adapter reads its snapshot and applies the
 * model's `TextEdit` through `surface.apply`, so Ace's own undo manager and
 * session stay authoritative.
 */
import {
    Capabilities,
    EditResult,
    EditorAdapter,
    Motion,
    Point,
    SelectionShape,
    TextObject,
} from "./contract"
import { LineEditor, LineEditorState } from "./line_editor"
import { AceSurface, aceDriver } from "./ace_surface"
import { lineStarts, pointAt } from "./textdoc"

const OK: EditResult = { ok: true }
const UNSUPPORTED: EditResult = { ok: false, reason: "unsupported" }

export class AceAdapter implements EditorAdapter {
    readonly id = "ace"
    readonly kind = "model" as const
    readonly capabilities: Capabilities = {
        multiline: true,
        linewise: true,
        search: true,
        indent: false,
        softLine: false,
        history: "editor",
    }

    private lineSelection: {
        anchor: number
        head: number
        reversed: boolean
    } | null = null
    private linesCache: string[] = []

    constructor(private readonly surface: AceSurface) {}

    /** The adapter for an Ace input, or null when the bridge cannot prove it. */
    static for(element: HTMLElement): AceAdapter | null {
        const surface = aceDriver.create(element)
        return surface instanceof AceSurface ? new AceAdapter(surface) : null
    }

    // ------------------------------------------------------------- reads

    private readModel(): LineEditor | null {
        try {
            const snapshot = this.surface.snapshot()
            const text = snapshot.text()
            const lines = text.split("\n")
            const starts = lineStarts(lines)
            this.linesCache = lines
            const model = new LineEditor(
                lines,
                pointAt(lines, starts, snapshot.selection.anchor),
                pointAt(lines, starts, snapshot.selection.head),
            )
            if (this.lineSelection) {
                const last = lines.length - 1
                const first = Math.max(0, Math.min(this.lineSelection.anchor, last))
                const focus = Math.max(0, Math.min(this.lineSelection.head, last))
                model.selectionKind = "line"
                model.lineReversed = this.lineSelection.reversed
                model.anchor = { line: first, column: 0 }
                model.head = { line: focus, column: 0 }
                model.caret = model.head
            }
            return model
        } catch (_) {
            return null
        }
    }

    private syncLineSelection(model: LineEditor): void {
        this.lineSelection = model.selectionKind === "line"
            ? {
                anchor: model.anchor.line,
                head: model.head.line,
                reversed: model.lineReversed,
            }
            : null
    }

    private writeSelection(model: LineEditor): void {
        if (this.lineSelection) {
            const first = Math.min(this.lineSelection.anchor, this.lineSelection.head)
            const last = Math.max(this.lineSelection.anchor, this.lineSelection.head)
            const starts = lineStarts(this.linesCache)
            const from = starts[first] ?? 0
            const to = last + 1 < this.linesCache.length
                ? starts[last + 1]
                : this.linesCache.join("\n").length
            const backward = this.lineSelection.head < this.lineSelection.anchor ||
                (this.lineSelection.head === this.lineSelection.anchor &&
                    this.lineSelection.reversed)
            this.surface.setSelection(backward ? to : from, backward ? from : to)
            return
        }
        this.surface.setSelection(
            model.offset(model.anchor),
            model.offset(model.head),
        )
    }

    private selection(mutate: (model: LineEditor) => boolean): boolean {
        const model = this.readModel()
        if (!model) return false
        if (!mutate(model)) return false
        this.syncLineSelection(model)
        this.writeSelection(model)
        return true
    }

    private async edit(
        mutate: (model: LineEditor) => boolean,
    ): Promise<EditResult> {
        const model = this.readModel()
        if (!model) return { ok: false, reason: "unsupported" }
        const before = model.text()
        if (!mutate(model)) return { ok: false, reason: "rejected" }
        this.lineSelection = null
        const change = model.takeEdit()
        if (!change) {
            this.writeSelection(model)
            return OK
        }
        const result = this.surface.apply({
            from: change.from,
            to: change.to,
            text: change.text,
            select: {
                anchor: change.selection.anchor,
                head: change.selection.head,
            },
        })
        if ("reason" in result) return { ok: false, reason: result.reason }
        return {
            ok: true,
            ...(change.text === ""
                ? { text: change.removed ?? before.slice(change.from, change.to) }
                : {}),
        }
    }

    // ----------------------------------------------------------- motions

    move(motion: Motion, count: number, extend: boolean): boolean {
        return this.selection(model => model.move(motion, count, extend))
    }

    selectObject(object: TextObject, around: boolean, change?: boolean): boolean {
        return this.selection(model => model.selectObject(object, around, change))
    }

    selectLines(count: number, extend: boolean): boolean {
        return this.selection(model => model.selectLines(count, extend))
    }

    convertSelection(kind: "char" | "line"): boolean {
        return this.selection(model => model.convertSelection(kind))
    }

    swapSelectionEnds(): boolean {
        return this.selection(model => model.swapSelectionEnds())
    }

    collapseSelection(to: "start" | "end" | "focus"): boolean {
        return this.selection(model => model.collapseSelection(to))
    }

    saveSelection(): unknown {
        return this.readModel()?.state() ?? null
    }

    restoreSelection(snapshot: unknown): boolean {
        if (!snapshot || typeof snapshot !== "object") return false
        const model = new LineEditor()
        model.restore(snapshot as LineEditorState)
        this.syncLineSelection(model)
        this.writeSelection(model)
        return true
    }

    // ------------------------------------------------------------- edits

    deleteSelection(linewise: boolean, _keepCaret?: boolean): Promise<EditResult> {
        return this.edit(model => model.deleteSelection(linewise))
    }

    replaceSelection(
        text: string,
        registerLinewise = false,
    ): Promise<EditResult> {
        return this.edit(model => model.replaceSelection(text, registerLinewise))
    }

    replaceChar(char: string, count: number): Promise<EditResult> {
        return this.edit(model => model.replaceChar(char, count))
    }

    deleteChars(count: number): Promise<EditResult> {
        return this.edit(model => model.deleteChars(count))
    }

    deleteToLineEnd(): Promise<EditResult> {
        return this.edit(model => model.deleteToLineEnd())
    }

    deleteLine(count: number): Promise<EditResult> {
        return this.edit(model => model.deleteLine(count))
    }

    clearLine(): Promise<EditResult> {
        return this.edit(model => model.clearLine())
    }

    openLine(where: "above" | "below"): Promise<EditResult> {
        return this.edit(model => model.openLine(where))
    }

    put(text: string, linewise: boolean, after: boolean): Promise<EditResult> {
        return this.edit(model => model.put(text, linewise, after))
    }

    indent(_shift: 1 | -1, _linewise: boolean): Promise<EditResult> {
        return Promise.resolve(UNSUPPORTED)
    }

    async undo(): Promise<boolean> {
        return this.surface.undo()
    }

    async redo(): Promise<boolean> {
        return this.surface.redo()
    }

    // ------------------------------------------------------------ search

    search(query: string, direction: "forward" | "backward"): boolean {
        return this.selection(model => model.search(query, direction))
    }

    searchMatch(
        query: string,
        direction: "forward" | "backward",
        count = 1,
        extend = false,
    ): boolean {
        return this.selection(model =>
            model.searchMatch(query, direction, count, extend))
    }

    searchWord(direction: "forward" | "backward"): boolean {
        return this.selection(model => model.searchWord(direction))
    }

    // -------------------------------------------- read-only observations

    selectionText(): string | null {
        if (this.lineSelection) {
            const first = Math.min(this.lineSelection.anchor, this.lineSelection.head)
            const last = Math.max(this.lineSelection.anchor, this.lineSelection.head)
            if (!this.linesCache.length) this.readModel()
            return this.linesCache.slice(first, last + 1)
                .map(line => line + "\n")
                .join("")
        }
        return this.readModel()?.selectionText() ?? null
    }

    selectionShape(): SelectionShape {
        if (this.lineSelection) return "line"
        return this.readModel()?.selectionShape() ?? "none"
    }

    caretLineText(): string {
        if (this.lineSelection) {
            const line = this.linesCache[this.lineSelection.head]
            if (line !== undefined) return line
        }
        return this.readModel()?.caretLineText() ?? ""
    }

    // ---------------------------------------------------------- terminal

    focus(): void {
        this.surface.focus()
    }

    reveal(): void {
        const model = this.readModel()
        if (model) this.surface.reveal(model.offset(model.caret))
    }
}
