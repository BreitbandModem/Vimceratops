/**
 * The rich adapter: a contenteditable host read through the block model.
 *
 * The read side is a projection of `editorLines` into the shared `LineEditor`,
 * with every point mapped back through `blockPointToDom`. Block-local carets
 * stay in the block model's `{block, offset}` space; the whole-document line
 * table is built only when a cross-line motion, object or search needs it.
 *
 * The contract facade stays thin: reads and rendering live in `rich_state`,
 * motions in `rich_motions`, edits in `rich_edits`, and the page-native
 * recipes in `rich_dom`, `rich_objects` and `rich_soft_line`.
 */
import {
    Capabilities,
    EditResult,
    EditorAdapter,
    Motion,
    SelectionShape,
    TextObject,
} from "./contract"
import {
    RichState,
    readModel,
    selection,
} from "./rich_state"
import {
    collapseSelection,
    convertSelection,
    move,
    saveSelection,
    selectLines,
    selectObject,
    swapSelectionEnds,
    restoreSelection as restoreSelectionState,
} from "./rich_motions"
import {
    deleteChars,
    deleteSelection,
    deleteToLineEnd,
    replaceChar,
} from "./rich_writes"
import {
    clearLine,
    deleteLine,
    indent,
    openLine,
    put,
    replaceSelection,
} from "./rich_lines"
import { dispatchHistoryKey } from "../vim/dom/keys"
import { siteHistory } from "../vim/sites/policies"
import { promoteSoftLine as promoteSoftLineHelper } from "./rich_soft_line"
import { revealCaret } from "../vim/reveal"

export class RichAdapter implements EditorAdapter {
    readonly id = "rich"
    readonly kind = "rich" as const
    readonly capabilities: Capabilities = {
        multiline: true,
        linewise: true,
        search: true,
        indent: false,
        softLine: true,
        history: "none",
        blocks: true,
    }

    private readonly state: RichState

    constructor(element: HTMLElement) {
        this.state = new RichState(element)
    }

    // ----------------------------------------------------------- motions

    move(motion: Motion, count: number, extend: boolean): boolean {
        return move(this.state, motion, count, extend)
    }

    selectObject(object: TextObject, around: boolean, change?: boolean): boolean {
        return selectObject(this.state, object, around, change)
    }

    selectLines(count: number, extend: boolean): boolean {
        return selectLines(this.state, count, extend)
    }

    convertSelection(kind: "char" | "line"): boolean {
        return convertSelection(this.state, kind)
    }

    swapSelectionEnds(): boolean {
        return swapSelectionEnds(this.state)
    }

    collapseSelection(to: "start" | "end" | "focus"): boolean {
        return collapseSelection(this.state, to)
    }

    saveSelection(): unknown {
        return saveSelection(this.state)
    }

    restoreSelection(snapshot: unknown): boolean {
        return restoreSelectionState(this.state, snapshot)
    }

    // ------------------------------------------------------------- edits

    deleteSelection(linewise: boolean, keepCaret = false): Promise<EditResult> {
        return deleteSelection(this.state, linewise, keepCaret)
    }

    replaceSelection(
        text: string,
        registerLinewise = false,
    ): Promise<EditResult> {
        return replaceSelection(this.state, text, registerLinewise)
    }

    replaceChar(char: string, count: number): Promise<EditResult> {
        return replaceChar(this.state, char, count)
    }

    deleteChars(count: number): Promise<EditResult> {
        return deleteChars(this.state, count)
    }

    deleteToLineEnd(): Promise<EditResult> {
        return deleteToLineEnd(this.state)
    }

    deleteLine(count: number): Promise<EditResult> {
        return deleteLine(this.state, count)
    }

    clearLine(): Promise<EditResult> {
        return clearLine(this.state)
    }

    openLine(where: "above" | "below"): Promise<EditResult> {
        return openLine(this.state, where)
    }

    put(text: string, linewise: boolean, after: boolean): Promise<EditResult> {
        return put(this.state, text, linewise, after)
    }

    indent(shift: 1 | -1, linewise: boolean): Promise<EditResult> {
        return indent(this.state, shift, linewise)
    }

    async undo(): Promise<boolean> {
        return this.history("undo")
    }

    async redo(): Promise<boolean> {
        return this.history("redo")
    }

    /** The page-first history cascade: a site hook, then the model's own
     * chord, then the browser command. */
    private async history(operation: "undo" | "redo"): Promise<boolean> {
        const host = this.state.host
        const site = siteHistory(host, operation)
        if (site !== null) return await site
        if (dispatchHistoryKey(host, operation)) return true
        return this.terminal(operation)
    }

    private terminal(command: "undo" | "redo"): boolean {
        try {
            return this.state.host.ownerDocument.execCommand(command)
        } catch (_) {
            return false
        }
    }

    async promoteSoftLine(): Promise<boolean> {
        return promoteSoftLineHelper(this.state.host)
    }

    // ------------------------------------------------------------ search

    search(query: string, direction: "forward" | "backward"): boolean {
        return selection(this.state, model => model.search(query, direction))
    }

    searchMatch(
        query: string,
        direction: "forward" | "backward",
        count = 1,
        extend = false,
    ): boolean {
        return selection(this.state, model =>
            model.searchMatch(query, direction, count, extend))
    }

    searchWord(direction: "forward" | "backward"): boolean {
        return selection(this.state, model => model.searchWord(direction))
    }

    // -------------------------------------------- read-only observations

    selectionText(): string | null {
        if (this.state.lineSelection) {
            const lines = this.state.linesCache
            if (!lines.length && !readModel(this.state)) return null
            const first = Math.min(
                this.state.lineSelection.anchor,
                this.state.lineSelection.head,
            )
            const last = Math.max(
                this.state.lineSelection.anchor,
                this.state.lineSelection.head,
            )
            return this.state.linesCache.slice(first, last + 1)
                .map(line => line.text + "\n")
                .join("")
        }
        return readModel(this.state)?.selectionText() ?? null
    }

    selectionShape(): SelectionShape {
        if (this.state.lineSelection) return "line"
        return readModel(this.state)?.selectionShape() ?? "none"
    }

    caretLineText(): string {
        if (this.state.lineSelection) {
            const line = this.state.linesCache[this.state.lineSelection.head]
            if (line) return line.text
        }
        return readModel(this.state)?.caretLineText() ?? ""
    }

    // ---------------------------------------------------------- terminal

    focus(): void {
        this.state.host.focus()
    }

    reveal(): void {
        revealCaret(this.state.host)
    }
}
