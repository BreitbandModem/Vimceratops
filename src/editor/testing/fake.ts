/**
 * The in-memory adapter: the executable specification for adapter v2.
 *
 * It wraps `LineEditor` (the shared pure operation model) and adds the
 * test-only history stack and focus/reveal counters. The flat, rich, model
 * and mirror adapters synchronise their substrate into the same `LineEditor`,
 * so this class defines the behaviour every adapter conforms to.
 */
import {
    Capabilities,
    EditResult,
    EditorAdapter,
    Motion,
    Point,
    SelectionShape,
    TextObject,
} from "../contract"
import { LineEditor, LineEditorState } from "../line_editor"

const fakeCapabilities: Capabilities = {
    multiline: true,
    linewise: true,
    search: true,
    indent: true,
    softLine: false,
    history: "editor",
}

const OK: EditResult = { ok: true }
const DECLINED: EditResult = { ok: false, reason: "rejected" }

export class FakeAdapter implements EditorAdapter {
    readonly id = "fake"
    readonly kind = "model" as const
    readonly capabilities = fakeCapabilities

    private model: LineEditor
    private past: LineEditorState[] = []
    private future: LineEditorState[] = []
    focusCount = 0
    revealCount = 0

    constructor(
        lines: string[] = [""],
        caret: Point = { line: 0, column: 0 },
        head?: Point,
    ) {
        this.model = new LineEditor(lines, caret, head)
    }

    /** Test-facing document view. */
    get lines(): string[] {
        return this.model.lines
    }

    get caret(): Point {
        return this.model.caret
    }

    // ------------------------------------------------------------- reads

    text(): string {
        return this.model.text()
    }

    caretLineText(): string {
        return this.model.caretLineText()
    }

    selectionText(): string | null {
        return this.model.selectionText()
    }

    selectionShape(): SelectionShape {
        return this.model.selectionShape()
    }

    // ----------------------------------------------------------- motions

    move(motion: Motion, count: number, extend: boolean): boolean {
        return this.model.move(motion, count, extend)
    }

    selectObject(object: TextObject, around: boolean, change?: boolean): boolean {
        return this.model.selectObject(object, around, change)
    }

    selectLines(count: number, extend: boolean): boolean {
        return this.model.selectLines(count, extend)
    }

    convertSelection(kind: "char" | "line"): boolean {
        return this.model.convertSelection(kind)
    }

    swapSelectionEnds(): boolean {
        return this.model.swapSelectionEnds()
    }

    collapseSelection(to: "start" | "end" | "focus"): boolean {
        return this.model.collapseSelection(to)
    }

    saveSelection(): unknown {
        return this.model.saveSelection()
    }

    restoreSelection(snapshot: unknown): boolean {
        return this.model.restoreSelection(snapshot)
    }

    // ------------------------------------------------------------- edits

    private edit(mutate: () => boolean): Promise<EditResult> {
        const before = this.model.state()
        const text = this.model.text()
        if (!mutate()) return Promise.resolve(DECLINED)
        this.past.push(before)
        this.future = []
        const change = this.model.takeEdit()
        return Promise.resolve({
            ...OK,
            ...(change && change.text === ""
                ? { text: change.removed ?? text.slice(change.from, change.to) }
                : {}),
        })
    }

    deleteSelection(linewise: boolean, _keepCaret?: boolean): Promise<EditResult> {
        return this.edit(() => this.model.deleteSelection(linewise))
    }

    replaceSelection(
        text: string,
        registerLinewise = false,
    ): Promise<EditResult> {
        return this.edit(() => this.model.replaceSelection(text, registerLinewise))
    }

    replaceChar(char: string, count: number): Promise<EditResult> {
        return this.edit(() => this.model.replaceChar(char, count))
    }

    deleteChars(count: number): Promise<EditResult> {
        return this.edit(() => this.model.deleteChars(count))
    }

    deleteToLineEnd(): Promise<EditResult> {
        return this.edit(() => this.model.deleteToLineEnd())
    }

    deleteLine(count: number): Promise<EditResult> {
        return this.edit(() => this.model.deleteLine(count))
    }

    clearLine(): Promise<EditResult> {
        return this.edit(() => this.model.clearLine())
    }

    openLine(where: "above" | "below"): Promise<EditResult> {
        return this.edit(() => this.model.openLine(where))
    }

    put(text: string, linewise: boolean, after: boolean): Promise<EditResult> {
        return this.edit(() => this.model.put(text, linewise, after))
    }

    indent(shift: 1 | -1, linewise: boolean): Promise<EditResult> {
        return this.edit(() => this.model.indent(shift, linewise))
    }

    async undo(): Promise<boolean> {
        const previous = this.past.pop()
        if (!previous) return false
        this.future.push(this.model.state())
        this.model.restore(previous)
        return true
    }

    async redo(): Promise<boolean> {
        const next = this.future.pop()
        if (!next) return false
        this.past.push(this.model.state())
        this.model.restore(next)
        return true
    }

    // ------------------------------------------------------------ search

    search(query: string, direction: "forward" | "backward"): boolean {
        return this.model.search(query, direction)
    }

    searchMatch(
        query: string,
        direction: "forward" | "backward",
        count = 1,
        extend = false,
    ): boolean {
        return this.model.searchMatch(query, direction, count, extend)
    }

    searchWord(direction: "forward" | "backward"): boolean {
        return this.model.searchWord(direction)
    }

    // ---------------------------------------------------------- terminal

    focus(): void {
        this.focusCount++
    }

    reveal(): void {
        this.revealCount++
    }
}
