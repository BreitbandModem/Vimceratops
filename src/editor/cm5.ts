/**
 * The CodeMirror 5 adapter: the page's `CodeMirror` document and selection,
 * projected into the shared `LineEditor`.
 *
 * The focused element is CM5's hidden textarea (or contenteditable input
 * field), never the document. `CM5Bridge` resolves the instance from the
 * `.CodeMirror` wrapper and reads/writes it through CM5's own API, so the
 * visible cursor and the document stay CM5's. CM5 owns undo history.
 */
import {
    Capabilities,
    EditResult,
    EditorAdapter,
    Motion,
    SelectionShape,
    TextObject,
} from "./contract"
import { LineEditor, LineEditorState } from "./line_editor"
import { CM5Bridge } from "./cm5_bridge"
import { lineStarts, pointAt } from "./textdoc"

const OK: EditResult = { ok: true }
const UNSUPPORTED: EditResult = { ok: false, reason: "unsupported" }

export class CM5Adapter implements EditorAdapter {
    readonly id = "cm5"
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
    private version = -1
    private readOnly = false

    constructor(private readonly bridge: CM5Bridge) {}

    /** The adapter for an element inside `.CodeMirror`, or null when the
     * page-realm probe cannot prove the CM5 instance. */
    static for(element: HTMLElement): CM5Adapter | null {
        try {
            const root = element.closest(".CodeMirror") as HTMLElement | null
            if (!root) return null
            const win = element.ownerDocument?.defaultView
            if (!win) return null
            const bridge = CM5Bridge.create(root, element, win)
            return bridge ? new CM5Adapter(bridge) : null
        } catch (_) {
            return null
        }
    }

    // ------------------------------------------------------------- reads

    private readModel(): LineEditor | null {
        try {
            const state = this.bridge.read(this.version)
            if (!state) return null
            if (typeof state.text === "string") {
                this.linesCache = state.text.split("\n")
            } else if (this.version !== state.version || !this.linesCache.length) {
                // The bridge should always include text on a version change.
                return null
            }
            this.version = state.version
            this.readOnly = state.readOnly
            const starts = lineStarts(this.linesCache)
            const model = new LineEditor(
                this.linesCache,
                pointAt(this.linesCache, starts, state.anchor),
                pointAt(this.linesCache, starts, state.head),
            )
            if (this.lineSelection) {
                const last = this.linesCache.length - 1
                const first = Math.max(
                    0,
                    Math.min(this.lineSelection.anchor, last),
                )
                const focus = Math.max(
                    0,
                    Math.min(this.lineSelection.head, last),
                )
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
            const first = Math.min(
                this.lineSelection.anchor,
                this.lineSelection.head,
            )
            const last = Math.max(
                this.lineSelection.anchor,
                this.lineSelection.head,
            )
            const starts = lineStarts(this.linesCache)
            const from = starts[first] ?? 0
            const to = last + 1 < this.linesCache.length
                ? starts[last + 1]
                : this.linesCache.join("\n").length
            const backward = this.lineSelection.head < this.lineSelection.anchor ||
                (this.lineSelection.head === this.lineSelection.anchor &&
                    this.lineSelection.reversed)
            this.bridge.setSelection(
                backward ? to : from,
                backward ? from : to,
            )
            return
        }
        this.bridge.setSelection(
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
        if (!model) return UNSUPPORTED
        if (this.readOnly) return UNSUPPORTED
        const before = model.text()
        if (!mutate(model)) return { ok: false, reason: "rejected" }
        this.lineSelection = null
        const change = model.takeEdit()
        if (!change) {
            this.writeSelection(model)
            return OK
        }
        if (!this.bridge.replace(
            change.from,
            change.to,
            change.text,
            change.selection.anchor,
            change.selection.head,
        ))
            return UNSUPPORTED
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
        return this.bridge.undo()
    }

    async redo(): Promise<boolean> {
        return this.bridge.redo()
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
            const first = Math.min(
                this.lineSelection.anchor,
                this.lineSelection.head,
            )
            const last = Math.max(
                this.lineSelection.anchor,
                this.lineSelection.head,
            )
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
        this.bridge.focus()
    }

    reveal(): void {
        const model = this.readModel()
        if (model) this.bridge.reveal(model.offset(model.caret))
    }
}
