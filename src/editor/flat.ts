/**
 * The flat adapter: an `input` or `textarea` value plus its selection.
 *
 * Reads and writes go through the shared `LineEditor`; the resulting
 * `TextEdit` is applied with the browser's own `insertText` so the page's
 * undo stack and `input` listeners see a normal edit. When the command
 * declines, the fallback splice keeps a page that blocks `execCommand`
 * working.
 */
import { applyToElem, isTextArea } from "../editor_utils"
import {
    Capabilities,
    EditResult,
    EditorAdapter,
    Motion,
    SelectionShape,
    TextObject,
} from "./contract"
import { LineEditor, LineEditorState } from "./line_editor"
import { lineStarts, pointAt } from "./textdoc"

const DECLINED: EditResult = { ok: false, reason: "unsupported" }

export class FlatAdapter implements EditorAdapter {
    readonly id = "flat"
    readonly kind = "flat" as const
    readonly capabilities: Capabilities
    /** Whole-line selections have no DOM shape on a flat field; the adapter
     * remembers the endpoints between calls. */
    private lineSelection: {
        anchor: number
        head: number
        reversed: boolean
    } | null = null

    constructor(private readonly element: HTMLInputElement | HTMLTextAreaElement) {
        const multiline = isTextArea(element)
        this.capabilities = {
            multiline,
            linewise: multiline,
            search: true,
            indent: false,
            softLine: false,
            history: "browser",
        }
    }

    // ------------------------------------------------------------- reads

    private read(): LineEditor {
        return applyToElem(this.element, (input: HTMLInputElement | HTMLTextAreaElement) => {
            const lines = input.value.split("\n")
            const starts = lineStarts(lines)
            const start = input.selectionStart ?? 0
            const end = input.selectionEnd ?? 0
            const backward = input.selectionDirection === "backward"
            const anchor = backward ? end : start
            const head = backward ? start : end
            const model = new LineEditor(
                lines,
                pointAt(lines, starts, anchor),
                pointAt(lines, starts, head),
            )
            if (this.lineSelection) {
                const last = lines.length - 1
                const firstLine = Math.max(0, Math.min(this.lineSelection.anchor, last))
                const headLine = Math.max(0, Math.min(this.lineSelection.head, last))
                model.selectionKind = "line"
                model.lineReversed = this.lineSelection.reversed
                model.anchor = { line: firstLine, column: 0 }
                model.head = { line: headLine, column: 0 }
                model.caret = model.head
            }
            return model
        })
    }

    /** Remember a line selection between calls, or drop it for a char one. */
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
        applyToElem(this.element, (input: HTMLInputElement | HTMLTextAreaElement) => {
            const starts = model.starts()
            if (this.lineSelection) {
                const first = Math.min(
                    this.lineSelection.anchor,
                    this.lineSelection.head,
                )
                const last = Math.max(
                    this.lineSelection.anchor,
                    this.lineSelection.head,
                )
                const from = starts[first] ?? 0
                const to = last + 1 < model.lines.length
                    ? starts[last + 1]
                    : input.value.length
                const backward = this.lineSelection.head < this.lineSelection.anchor ||
                    (this.lineSelection.head === this.lineSelection.anchor &&
                        this.lineSelection.reversed)
                // selectionStart/End are always the lower/upper offsets; the
                // direction is the third argument.
                input.setSelectionRange(
                    Math.min(from, to),
                    Math.max(from, to),
                    backward ? "backward" : "forward",
                )
                return
            }
            const anchor = model.offset(model.anchor)
            const head = model.offset(model.head)
            input.setSelectionRange(
                Math.min(anchor, head),
                Math.max(anchor, head),
                head < anchor ? "backward" : "forward",
            )
        })
    }

    private selection(mutate: (model: LineEditor) => boolean): boolean {
        const model = this.read()
        if (!mutate(model)) return false
        this.syncLineSelection(model)
        this.writeSelection(model)
        return true
    }

    private async edit(
        mutate: (model: LineEditor) => boolean,
    ): Promise<EditResult> {
        const model = this.read()
        const before = model.text()
        if (!mutate(model)) return DECLINED
        this.lineSelection = null
        const change = model.takeEdit()
        if (!change) {
            this.writeSelection(model)
            return { ok: true }
        }
        applyToElem(this.element, (input: HTMLInputElement | HTMLTextAreaElement) => {
            input.setSelectionRange(change.from, change.to)
            let executed = false
            try {
                executed = input.ownerDocument.execCommand(
                    "insertText",
                    false,
                    change.text,
                )
            } catch (_) {
                executed = false
            }
            if (!executed) {
                input.value =
                    input.value.slice(0, change.from) +
                    change.text +
                    input.value.slice(change.to)
                const event = input.ownerDocument.createEvent("Event")
                event.initEvent("input", true, true)
                input.dispatchEvent(event)
            }
        })
        this.writeSelection(model)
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
        if (!this.capabilities.linewise) return false
        return this.selection(model => model.selectLines(count, extend))
    }

    convertSelection(kind: "char" | "line"): boolean {
        if (kind === "line" && !this.capabilities.linewise) return false
        return this.selection(model => model.convertSelection(kind))
    }

    swapSelectionEnds(): boolean {
        return this.selection(model => model.swapSelectionEnds())
    }

    collapseSelection(to: "start" | "end" | "focus"): boolean {
        return this.selection(model => model.collapseSelection(to))
    }

    saveSelection(): unknown {
        return this.read().state()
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
        if (linewise && !this.capabilities.linewise)
            return Promise.resolve({ ok: false, reason: "unsupported" })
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
        if (!this.capabilities.linewise)
            return Promise.resolve({ ok: false, reason: "unsupported" })
        return this.edit(model => model.deleteLine(count))
    }

    clearLine(): Promise<EditResult> {
        return this.edit(model => model.clearLine())
    }

    openLine(where: "above" | "below"): Promise<EditResult> {
        if (!this.capabilities.multiline)
            return Promise.resolve({ ok: false, reason: "unsupported" })
        return this.edit(model => model.openLine(where))
    }

    put(text: string, linewise: boolean, after: boolean): Promise<EditResult> {
        if (linewise && !this.capabilities.linewise)
            return Promise.resolve({ ok: false, reason: "unsupported" })
        return this.edit(model => model.put(text, linewise, after))
    }

    indent(shift: 1 | -1, linewise: boolean): Promise<EditResult> {
        if (!this.capabilities.indent)
            return Promise.resolve({ ok: false, reason: "unsupported" })
        return this.edit(model => model.indent(shift, linewise))
    }

    async undo(): Promise<boolean> {
        return this.terminal("undo")
    }

    async redo(): Promise<boolean> {
        return this.terminal("redo")
    }

    private terminal(command: "undo" | "redo"): boolean {
        try {
            return this.element.ownerDocument.execCommand(command)
        } catch (_) {
            return false
        }
    }

    // ------------------------------------------------------ whole-document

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

    // ----------------------------------------------------------- reads (2)

    selectionText(): string | null {
        if (this.lineSelection) {
            const lines = this.read().lines
            const first = Math.min(this.lineSelection.anchor, this.lineSelection.head)
            const last = Math.max(this.lineSelection.anchor, this.lineSelection.head)
            return lines.slice(first, last + 1)
                .map(line => line + "\n")
                .join("")
        }
        return this.read().selectionText()
    }

    selectionShape(): SelectionShape {
        return this.lineSelection ? "line" : this.read().selectionShape()
    }

    caretLineText(): string {
        if (this.lineSelection) {
            const lines = this.read().lines
            return lines[this.lineSelection.head] ?? ""
        }
        return this.read().caretLineText()
    }

    // ---------------------------------------------------------- terminal

    focus(): void {
        this.element.focus()
    }

    reveal(): void {
        try {
            this.element.scrollIntoView({ block: "nearest" })
        } catch (_) {
            // Layout-free test realms have no scrollIntoView geometry.
        }
    }
}
