/**
 * The pure line model behind every adapter: a document of logical lines, a
 * caret and a char/line selection, with the Vim operations implemented once.
 *
 * `FakeAdapter` exposes it directly; substrate adapters synchronise a value,
 * an editor session or a block model into it, run the operation, and apply the
 * recorded `TextEdit` through their own write channel. This is the one place
 * that defines what `deleteLine`, `put`, `selectObject` and friends mean.
 */
import { Motion, Point, SelectionShape, TextObject } from "./contract"
import {
    clampPoint,
    documentText,
    lineStarts,
    offsetAt,
    ordered,
    pointAt,
    spanText,
} from "./textdoc"
import {
    backwardWordEndTarget,
    bracketPair,
    changeWordTarget,
    findOperatorRange,
    lineBounds,
    lineMoveTarget,
    motionTarget,
    paragraphBounds,
    parenPair,
    quotePair,
    searchMatchAt,
    searchWrapIndex,
    vimBigWordTarget,
    vimFindTarget,
    vimWordTarget,
    wordEndTarget,
    wordTextBounds,
} from "../vim/text"

/** One whole-document replacement, in offsets over `lines.join("\n")`, with
 * the selection after it. Substrate adapters apply it through their own
 * channel (execCommand, a DOM range, an editor session). */
export interface TextEdit {
    from: number
    to: number
    text: string
    selection: { anchor: number; head: number }
    /** The removed register text for a delete/change. Whole-line deletes
     * carry each selected line with its newline, which can differ from the
     * raw replaced range at the end of the document. */
    removed?: string
}

export interface LineEditorState {
    lines: string[]
    caret: Point
    anchor: Point
    head: Point
    selectionKind: "char" | "line"
    /** A line selection over a single line has no text direction of its
     * own; `o` flips this flag so the rendered selection stays visible. */
    lineReversed: boolean
}

export class LineEditor {
    lines: string[]
    caret: Point
    anchor: Point
    head: Point
    selectionKind: "char" | "line" = "char"
    lineReversed = false
    /** The edit produced by the last mutating verb, for the substrate. */
    lastEdit: TextEdit | null = null

    constructor(
        lines: string[] = [""],
        caret: Point = { line: 0, column: 0 },
        head?: Point,
    ) {
        this.lines = lines.length ? lines.slice() : [""]
        const start = this.clamp(caret)
        const focus = head ? this.clamp(head) : start
        this.anchor = start
        this.head = focus
        this.caret = focus
    }

    // ------------------------------------------------------------ reads

    text(): string {
        return documentText(this.lines)
    }

    caretLineText(): string {
        return this.lines[this.caret.line] ?? ""
    }

    selectionShape(): SelectionShape {
        if (this.selectionKind === "line") return "line"
        return this.same(this.anchor, this.head) ? "none" : "char"
    }

    selectionText(): string | null {
        if (this.selectionKind === "line") {
            const first = Math.min(this.anchor.line, this.head.line)
            const last = Math.max(this.anchor.line, this.head.line)
            return this.lines.slice(first, last + 1)
                .map(line => line + "\n")
                .join("")
        }
        if (this.same(this.anchor, this.head)) return null
        const { first, last } = ordered(this.anchor, this.head)
        return spanText(this.lines, this.starts(), first, last)
    }

    starts(): number[] {
        return lineStarts(this.lines)
    }

    offset(point: Point = this.caret): number {
        return offsetAt(this.lines, this.starts(), point)
    }

    point(offset: number): Point {
        return pointAt(this.lines, this.starts(), offset)
    }

    state(): LineEditorState {
        return {
            lines: this.lines.slice(),
            caret: { ...this.caret },
            anchor: { ...this.anchor },
            head: { ...this.head },
            selectionKind: this.selectionKind,
            lineReversed: this.lineReversed,
        }
    }

    saveSelection(): LineEditorState {
        return this.state()
    }

    restoreSelection(snapshot: unknown): boolean {
        if (!snapshot || typeof snapshot !== "object") return false
        this.restore(snapshot as LineEditorState)
        return true
    }

    restore(state: LineEditorState): void {
        this.lines = state.lines.slice()
        this.caret = { ...state.caret }
        this.anchor = { ...state.anchor }
        this.head = { ...state.head }
        this.selectionKind = state.selectionKind
        this.lineReversed = state.lineReversed
        this.lastEdit = null
    }

    takeEdit(): TextEdit | null {
        const edit = this.lastEdit
        this.lastEdit = null
        return edit
    }

    private clamp(point: Point): Point {
        return clampPoint(this.lines, point)
    }

    private same(a: Point, b: Point): boolean {
        return a.line === b.line && a.column === b.column
    }

    private setChar(anchor: Point, head: Point): void {
        this.selectionKind = "char"
        this.lineReversed = false
        this.anchor = this.clamp(anchor)
        this.head = this.clamp(head)
        this.caret = this.head
    }

    private collapse(point: Point = this.head): void {
        this.selectionKind = "char"
        this.lineReversed = false
        this.anchor = this.clamp(point)
        this.head = this.anchor
        this.caret = this.head
    }

    // ---------------------------------------------------------- motions

    move(motion: Motion, count = 1, extend = false): boolean {
        const repeat = Math.max(1, count)
        if (typeof motion === "object") {
            let offset = this.offset()
            let moved = false
            for (let index = 0; index < repeat; index++) {
                const from = offset
                const target = vimFindTarget(
                    this.text(),
                    offset,
                    motion.find,
                    motion.kind,
                    motion.repeat || index > 0,
                )
                if (target === null) return moved
                offset = target
                moved = true
                if (motion.operator && extend) {
                    const range = findOperatorRange(
                        from,
                        target,
                        motion.kind,
                    )
                    if (!range) return moved
                    this.setChar(this.point(range[0]), this.point(range[1]))
                } else {
                    this.landAt(offset, extend)
                }
            }
            return moved
        }

        let moved = false
        for (let index = 0; index < repeat; index++) {
            const target = this.targetFor(motion)
            if (target === null) return moved
            this.landAt(target, extend)
            moved = true
        }
        return moved
    }

    private targetFor(motion: Exclude<Motion, object>): number | null {
        const text = this.text()
        const caret = this.offset()
        switch (motion) {
            case "forward_char":
                return Math.min(text.length, caret + 1)
            case "backward_char":
                return Math.max(0, caret - 1)
            case "next_line":
                return lineMoveTarget(text, caret, 1)
            case "previous_line":
                return lineMoveTarget(text, caret, -1)
            case "forward_word":
                return vimWordTarget(text, caret, "forward")
            case "backward_word":
                return vimWordTarget(text, caret, "backward")
            case "big_word":
                return vimBigWordTarget(text, caret, "forward")
            case "backward_big_word":
                return vimBigWordTarget(text, caret, "backward")
            case "word_end":
                return wordEndTarget(text, caret, false)
            case "big_word_end":
                return wordEndTarget(text, caret, true)
            case "backward_word_end":
                return backwardWordEndTarget(text, caret, false)
            case "backward_big_word_end":
                return backwardWordEndTarget(text, caret, true)
            default:
                return motionTarget(text, caret, motion)
        }
    }

    private landAt(offset: number, extend: boolean): void {
        const point = this.point(offset)
        if (this.selectionKind === "line" && extend) {
            // Visual-line j/k/gg/G move the focus line, not the text point.
            this.head = { line: point.line, column: 0 }
            this.caret = this.head
            return
        }
        if (!extend) {
            this.collapse(point)
            return
        }
        if (this.selectionShape() === "none") this.anchor = this.caret
        this.selectionKind = "char"
        this.head = point
        this.caret = point
    }

    selectObject(object: TextObject, around: boolean, change = false): boolean {
        const text = this.text()
        const caret = this.offset()
        const selected = this.selectionShape() === "char"
        if (object === "paragraph") {
            // A change keeps the paragraph's final break so the replacement
            // gets a line of its own between blank lines.
            const bounds = paragraphBounds(text, caret, around, change)
            if (!bounds) return false
            const first = this.point(bounds[0])
            // bounds[1] is the next paragraph's first offset (or the text
            // end), so the last selected line is the one before it.
            const last = this.point(
                bounds[1] > bounds[0] ? bounds[1] - 1 : bounds[1],
            )
            this.selectionKind = "line"
            this.anchor = { line: first.line, column: 0 }
            this.head = { line: last.line, column: 0 }
            this.caret = this.head
            return true
        }
        if (object === "word" || object === "big_word") {
            if (change && object === "word") {
                const end = changeWordTarget(text, caret)
                if (end === caret) return false
                this.setChar(this.point(caret), this.point(end))
                return true
            }
            const bounds = wordTextBounds(
                text,
                caret,
                around,
                object === "big_word",
                selected,
            )
            if (!bounds) return false
            this.setChar(this.point(bounds[0]), this.point(bounds[1]))
            return true
        }
        const pair = this.findPair(object, text, caret)
        if (!pair) return false
        this.setChar(
            this.point(around ? pair[0] : pair[0] + 1),
            this.point(around ? pair[1] + 1 : pair[1]),
        )
        return true
    }

    private findPair(
        object: TextObject,
        text: string,
        caret: number,
    ): [number, number] | null {
        switch (object) {
            case "parens": return parenPair(text, caret)
            case "brackets": return bracketPair(text, caret)
            case "quotes": return quotePair(text, caret)
            case "single_quotes": return quotePair(text, caret, "'")
            case "backticks":
            case "code_span": return quotePair(text, caret, "`")
            default: return null
        }
    }

    selectLines(count = 1, extend = false): boolean {
        const existing = this.selectionShape() !== "none"
        const focus = this.selectionKind === "line"
            ? this.head.line
            : this.caret.line
        // V from a character selection takes the anchor's line too, as Vim
        // does; a collapsed caret starts on its own line.
        const anchor = existing ? this.anchor.line : this.caret.line
        const last = Math.min(
            this.lines.length - 1,
            Math.max(0, focus + Math.max(1, count) - 1),
        )
        this.selectionKind = "line"
        this.lineReversed = false
        this.anchor = { line: anchor, column: 0 }
        this.head = { line: last, column: 0 }
        this.caret = this.head
        return true
    }

    convertSelection(kind: "char" | "line"): boolean {
        if (kind === "line") {
            if (this.selectionShape() === "none") return false
            const first = Math.min(this.anchor.line, this.head.line)
            const last = Math.max(this.anchor.line, this.head.line)
            this.selectionKind = "line"
            this.lineReversed = false
            this.anchor = { line: first, column: 0 }
            this.head = { line: last, column: 0 }
            this.caret = this.head
            return true
        }
        if (this.selectionKind !== "line") return false
        const first = Math.min(this.anchor.line, this.head.line)
        const last = Math.max(this.anchor.line, this.head.line)
        this.setChar(
            { line: first, column: 0 },
            { line: last, column: this.lines[last].length },
        )
        return true
    }

    swapSelectionEnds(): boolean {
        if (this.selectionShape() === "none") return false
        if (this.selectionKind === "line" &&
            this.anchor.line === this.head.line) {
            // `o` on one selected line flips the rendered direction.
            this.lineReversed = !this.lineReversed
            this.caret = this.head
            return true
        }
        const anchor = this.anchor
        this.anchor = this.head
        this.head = anchor
        this.lineReversed = false
        this.caret = this.head
        return true
    }

    collapseSelection(to: "start" | "end" | "focus"): boolean {
        if (this.selectionShape() === "none") return false
        if (to === "focus") {
            this.collapse(this.head)
            return true
        }
        const lower = this.selectionKind === "line"
            ? { line: Math.min(this.anchor.line, this.head.line), column: 0 }
            : ordered(this.anchor, this.head).first
        const upper = this.selectionKind === "line"
            ? { line: Math.max(this.anchor.line, this.head.line), column: 0 }
            : ordered(this.anchor, this.head).last
        this.collapse(to === "start" ? lower : upper)
        return true
    }

    // ------------------------------------------------------------ edits

    /** The offset range that replaces whole lines [first, last], including the
     * trailing break when a following line exists, or the preceding one when
     * the range ends the document. */
    private lineRange(first: number, last: number): { from: number; to: number } {
        const starts = this.starts()
        if (last + 1 < this.lines.length)
            return { from: starts[first], to: starts[last + 1] }
        if (first > 0) return { from: starts[first] - 1, to: this.text().length }
        return { from: starts[first], to: this.text().length }
    }

    private applyEdit(
        from: number,
        to: number,
        text: string,
        caret: (editor: LineEditor) => Point,
        removed?: string,
    ): void {
        const value = this.text()
        const next = value.slice(0, from) + text + value.slice(to)
        this.lines = next.split("\n")
        if (!this.lines.length) this.lines = [""]
        // The caret is resolved against the new document: a replacement may
        // have changed the line structure.
        this.collapse(caret(this))
        this.lastEdit = {
            from,
            to,
            text,
            selection: {
                anchor: this.offset(this.anchor),
                head: this.offset(this.head),
            },
            removed: removed ?? value.slice(from, to),
        }
    }

    deleteSelection(linewise: boolean): boolean {
        const shape = this.selectionShape()
        if (shape === "none") return false
        if (linewise || shape === "line") {
            const first = Math.min(this.anchor.line, this.head.line)
            const last = Math.max(this.anchor.line, this.head.line)
            const range = this.lineRange(first, last)
            const removed = this.lines.slice(first, last + 1)
                .map(line => line + "\n")
                .join("")
            this.applyEdit(range.from, range.to, "", editor => ({
                line: Math.max(0, Math.min(first, editor.lines.length - 1)),
                column: 0,
            }), removed)
            return true
        }
        const { first, last } = ordered(this.anchor, this.head)
        const start = this.offset(first)
        this.applyEdit(start, this.offset(last), "", editor => editor.point(start))
        return true
    }

    replaceSelection(text: string, registerLinewise = false): boolean {
        if (this.selectionShape() === "none") return false
        if (this.selectionKind === "line" || registerLinewise) {
            const first = Math.min(this.anchor.line, this.head.line)
            const last = Math.max(this.anchor.line, this.head.line)
            if (registerLinewise) {
                // A linewise register replaces the whole line units it
                // touches, whether the selection was charwise or linewise.
                const range = this.lineRange(first, last)
                const replacement = text.replace(/\n$/, "")
                const inserted = last + 1 < this.lines.length
                    ? replacement + "\n"
                    : first > 0 ? "\n" + replacement : replacement
                this.applyEdit(range.from, range.to, inserted, () => ({
                    line: first,
                    column: 0,
                }))
                return true
            }
            if (first === last) {
                // A charwise register over selected lines makes the first
                // line its text and keeps the line itself.
                const start = this.offset({ line: first, column: 0 })
                const end = start + this.lines[first].length
                this.applyEdit(start, end, text,
                    editor => editor.point(start + text.length))
                return true
            }
            const starts = this.starts()
            const from = starts[first]
            const to = last + 1 < this.lines.length
                ? starts[last + 1]
                : this.text().length
            const inserted = last + 1 < this.lines.length
                ? text + "\n"
                : text
            this.applyEdit(from, to, inserted, () => ({
                line: first,
                column: 0,
            }))
            return true
        }
        const { first, last } = ordered(this.anchor, this.head)
        const start = this.offset(first)
        this.applyEdit(start, this.offset(last), text,
            editor => editor.point(start + text.length))
        return true
    }

    replaceChar(char: string, count: number): boolean {
        const caret = this.offset()
        const [, lineEnd] = lineBounds(this.text(), caret)
        const to = Math.min(lineEnd, caret + Math.max(1, count))
        if (to <= caret) return false
        this.applyEdit(caret, to, char.repeat(to - caret),
            editor => editor.point(caret + (to - caret) * char.length))
        return true
    }

    deleteChars(count: number): boolean {
        const caret = this.offset()
        const [, lineEnd] = lineBounds(this.text(), caret)
        const to = Math.min(lineEnd, caret + Math.max(1, count))
        if (to <= caret) return false
        this.applyEdit(caret, to, "", editor => editor.point(caret))
        return true
    }

    deleteToLineEnd(): boolean {
        const caret = this.offset()
        const [, lineEnd] = lineBounds(this.text(), caret)
        if (lineEnd <= caret) return false
        return this.deleteChars(lineEnd - caret)
    }

    deleteLine(count: number): boolean {
        const first = this.caret.line
        const last = Math.min(
            this.lines.length - 1,
            first + Math.max(1, count) - 1,
        )
        if (!this.selectLines(last - first + 1, false)) return false
        return this.deleteSelection(true)
    }

    clearLine(): boolean {
        const line = this.caret.line
        const start = this.offset({ line, column: 0 })
        const end = this.offset({ line, column: this.lines[line].length })
        if (end === start) {
            this.collapse({ line, column: 0 })
            this.lastEdit = null
            return true
        }
        const removed = this.lines[line] + "\n"
        this.applyEdit(start, end, "", () => ({ line, column: 0 }), removed)
        return true
    }

    openLine(where: "above" | "below"): boolean {
        const index = where === "above" ? this.caret.line : this.caret.line + 1
        const starts = this.starts()
        const at = index < this.lines.length
            ? starts[index]
            : this.text().length
        this.applyEdit(at, at, "\n", () => ({ line: index, column: 0 }))
        return true
    }

    put(text: string, linewise: boolean, after: boolean): boolean {
        if (!linewise) {
            const caret = this.offset()
            this.applyEdit(caret, caret, text,
                editor => editor.point(caret + text.length))
            return true
        }
        const index = this.caret.line + (after ? 1 : 0)
        const starts = this.starts()
        const replacement = text.replace(/\n$/, "")
        if (index < this.lines.length) {
            const at = starts[index]
            this.applyEdit(at, at, replacement + "\n", () => ({
                line: index,
                column: 0,
            }))
        } else {
            const at = this.text().length
            const prefix = this.lines.length ? "\n" : ""
            this.applyEdit(at, at, prefix + replacement, () => ({
                line: index,
                column: 0,
            }))
        }
        return true
    }

    indent(shift: 1 | -1, linewise: boolean): boolean {
        const first = linewise
            ? Math.min(this.anchor.line, this.head.line)
            : this.caret.line
        const last = linewise
            ? Math.max(this.anchor.line, this.head.line)
            : this.caret.line
        let changed = false
        for (let line = first; line <= last; line++) {
            const value = this.lines[line]
            if (shift === 1) {
                this.lines[line] = "  " + value
                changed = true
            } else if (value.startsWith("  ")) {
                this.lines[line] = value.slice(2)
                changed = true
            } else if (value.startsWith(" ")) {
                this.lines[line] = value.slice(1)
                changed = true
            }
        }
        if (!changed) return false
        if (this.caret.line >= first && this.caret.line <= last) {
            this.caret = {
                line: this.caret.line,
                column: Math.max(0, this.caret.column + (shift === 1 ? 2 : -2)),
            }
            this.anchor = this.caret
            this.head = this.caret
        }
        // Indent is a line-prefix operation; substrate adapters that support it
        // apply their own channel rather than a whole-text replacement.
        this.lastEdit = null
        return true
    }

    search(query: string, direction: "forward" | "backward"): boolean {
        if (!query) return false
        const text = this.text()
        const shape = this.selectionShape()
        const from = direction === "backward"
            ? (shape === "none" ? this.offset() : Math.min(this.offset(this.anchor), this.offset(this.head)))
            : (shape === "none"
                ? this.offset() + 1
                : Math.max(this.offset(this.anchor), this.offset(this.head)))
        const found = searchWrapIndex(text, query, from, direction === "backward")
        if (found === null) return false
        this.setChar(this.point(found), this.point(found + query.length))
        return true
    }

    /** Vim's gn/gN: select the current match (when the caret or exact
     * selection is on one) or the next one in the requested direction.
     * `count` picks the count-th match; `extend` keeps the visual anchor
     * and stretches the selection to the next match. */
    searchMatch(
        query: string,
        direction: "forward" | "backward",
        count = 1,
        extend = false,
    ): boolean {
        if (!query) return false
        const text = this.text()
        const backward = direction === "backward"
        const times = Math.max(1, count)
        if (extend && this.selectionShape() === "char")
            return this.extendSearchMatch(text, query, backward, times)
        let current: [number, number] | null = null
        if (this.selectionShape() === "char") {
            const { first, last } = ordered(this.anchor, this.head)
            const start = this.offset(first)
            const end = this.offset(last)
            if (end - start === query.length &&
                text.slice(start, end).toLowerCase() === query.toLowerCase())
                current = [start, end]
        }
        if (!current) current = searchMatchAt(text, query, this.offset())
        let match = current
        if (!match) {
            const found = searchWrapIndex(text, query, this.offset(), backward)
            if (found === null) return false
            match = [found, found + query.length]
        }
        for (let step = 1; step < times; step++) {
            const found = searchWrapIndex(
                text,
                query,
                backward ? match[0] : match[1],
                backward,
            )
            if (found === null) return false
            match = [found, found + query.length]
        }
        this.setChar(this.point(match[0]), this.point(match[1]))
        return true
    }

    private extendSearchMatch(
        text: string,
        query: string,
        backward: boolean,
        count: number,
    ): boolean {
        const anchor = this.offset(this.anchor)
        const head = this.offset(this.head)
        const lower = Math.min(anchor, head)
        const upper = Math.max(anchor, head)
        if (backward) {
            const found = searchWrapIndex(text, query, lower, true)
            if (found === null) return false
            let match: [number, number] = [found, found + query.length]
            for (let step = 1; step < count; step++) {
                const previous = searchWrapIndex(text, query, match[0], true)
                if (previous === null) return false
                match = [previous, previous + query.length]
            }
            this.selectionKind = "char"
            this.lineReversed = false
            this.anchor = this.point(upper)
            this.head = this.point(match[0])
            this.caret = this.head
            return true
        }
        let match = searchMatchAt(text, query, head)
        if (!match) {
            const found = searchWrapIndex(text, query, head, false)
            if (found === null) return false
            match = [found, found + query.length]
        }
        for (let step = 1; step < count; step++) {
            const next = searchWrapIndex(text, query, match[1], false)
            if (next === null) return false
            match = [next, next + query.length]
        }
        this.selectionKind = "char"
        this.lineReversed = false
        this.anchor = this.point(lower)
        this.head = this.point(match[1])
        this.caret = this.head
        return true
    }

    searchWord(direction: "forward" | "backward"): boolean {
        const word = wordTextBounds(this.text(), this.offset(), false)
        if (!word) return false
        return this.search(this.text().slice(word[0], word[1]), direction)
    }
}
