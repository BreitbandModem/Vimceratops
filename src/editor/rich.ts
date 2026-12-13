/**
 * The rich adapter: a contenteditable host read through the block model.
 *
 * The read side is a projection of `editorLines` into the shared `LineEditor`,
 * with every point mapped back through `blockPointToDom`. Block-local carets
 * stay in the block model's `{block, offset}` space; the whole-document line
 * table is built only when a cross-line motion, object or search needs it.
 *
 * The write side lands in Phase 3.3; until then every mutating verb declines.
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
import { LineEditor } from "./line_editor"
import {
    BlockPoint,
    EditorLine,
    blockBoundary,
    blockCaret,
    blockCaretAt,
    blockMotionTarget,
    blockPointToDom,
    blockWordStartTarget,
    caretEditor,
    editorLineAtCaret,
    editorLines,
    lineContentEnd,
    lineContentStart,
    lineIndexAt,
    lineUnitFor,
    setBlockCaret,
    unitContentEnd,
} from "../vim/dom/model"
import {
    changeWordTarget,
    lineBounds,
    vimFindTarget,
    wordTextBounds,
} from "../vim/text"
import { deleteRichSelection, dispatchSyntheticInsert } from "../vim/dom/keys"
import {
    dispatchPreferredSiteKey,
    dispatchSiteBoundaryKey,
    setSiteCaret,
    siteDeleteLine,
    siteInsertText,
    siteMotionTarget,
    siteReplaceText,
    siteSettleMs,
} from "../vim/sites/policies"
import { semanticKeyForMotion } from "../vim/sites/keys"
import { promoteSoftLine as promoteSoftLineHelper } from "../vim/soft_line"
import { openLineRich, putRichLinewise } from "../vim/put"
import { revealCaret } from "../vim/reveal"
import { lineStarts, offsetAt, ordered, pointAt } from "./textdoc"

const UNSUPPORTED: EditResult = { ok: false, reason: "unsupported" }
const REJECTED: EditResult = { ok: false, reason: "rejected" }
const OK = { ok: true } as const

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
    }

    /** Whole-line selections have no text-level caret; remember the lines. */
    private lineSelection: { anchor: number; head: number } | null = null
    private linesCache: EditorLine[] = []

    constructor(private readonly element: HTMLElement) {}

    private host(): HTMLElement {
        return caretEditor(this.element)
    }

    // ------------------------------------------------------------- reads

    private pointFor(
        host: HTMLElement,
        lines: EditorLine[],
        node: Node,
        offset: number,
    ): Point | null {
        if (!host.contains(node)) return null
        const caret = blockCaretAt(host, node, offset)
        if (!caret) return null
        const index = lineIndexAt(lines, caret.block, caret.textOffset)
        if (index < 0) return null
        const line = lines[index]
        return {
            line: index,
            column: Math.max(
                0,
                Math.min(caret.textOffset - line.start, line.text.length),
            ),
        }
    }

    private readModel(): LineEditor | null {
        const host = this.host()
        try {
            const at = editorLineAtCaret(host)
            if (!at) return null
            const lines = at.lines
            this.linesCache = lines
            const caret = blockCaret(host)
            let caretPoint: Point = { line: at.index, column: 0 }
            if (caret) {
                const line = lines[at.index]
                caretPoint = {
                    line: at.index,
                    column: Math.max(
                        0,
                        Math.min(caret.textOffset - line.start, line.text.length),
                    ),
                }
            }
            let anchor = caretPoint
            let head = caretPoint
            const selection = host.ownerDocument.getSelection()
            if (
                !this.lineSelection &&
                selection &&
                !selection.isCollapsed &&
                selection.anchorNode &&
                selection.focusNode
            ) {
                const a = this.pointFor(
                    host, lines, selection.anchorNode, selection.anchorOffset)
                const h = this.pointFor(
                    host, lines, selection.focusNode, selection.focusOffset)
                if (a && h) {
                    anchor = a
                    head = h
                }
            }
            const model = new LineEditor(
                lines.map(line => line.text),
                anchor,
                head,
            )
            if (this.lineSelection) {
                const last = lines.length - 1
                const first = Math.max(0, Math.min(this.lineSelection.anchor, last))
                const focus = Math.max(0, Math.min(this.lineSelection.head, last))
                model.selectionKind = "line"
                model.anchor = { line: first, column: 0 }
                model.head = { line: focus, column: 0 }
                model.caret = model.head
            }
            return model
        } catch (_) {
            return null
        }
    }

    /** Remember a line selection between calls, or drop it for a char one. */
    private syncLineSelection(model: LineEditor): void {
        this.lineSelection = model.selectionKind === "line"
            ? { anchor: model.anchor.line, head: model.head.line }
            : null
    }

    private domPoint(lines: EditorLine[], point: Point): [Node, number] | null {
        const line = lines[Math.max(0, Math.min(point.line, lines.length - 1))]
        if (!line) return null
        const column = Math.max(0, Math.min(point.column, line.text.length))
        const [node, offset] = blockPointToDom(line.block, line.start + column)
        return node ? [node, offset] : null
    }

    private render(model: LineEditor): void {
        const host = this.host()
        const lines = this.linesCache
        const selection = host.ownerDocument.getSelection()
        if (!selection || !lines.length) return
        if (this.lineSelection) {
            const first = Math.min(
                this.lineSelection.anchor,
                this.lineSelection.head,
            )
            const last = Math.max(
                this.lineSelection.anchor,
                this.lineSelection.head,
            )
            const firstLine = lines[first]
            const lastLine = lines[last]
            if (!firstLine || !lastLine) return
            const start = lineContentStart(firstLine)
            const end = lineContentEnd(lastLine)
            if (start[0] && end[0] &&
                host.contains(start[0]) && host.contains(end[0])) {
                const backward = this.lineSelection.head < this.lineSelection.anchor
                if (backward)
                    selection.setBaseAndExtent(end[0], end[1], start[0], start[1])
                else
                    selection.setBaseAndExtent(start[0], start[1], end[0], end[1])
                revealCaret(host)
                return
            }
        }
        const anchor = this.domPoint(lines, model.anchor)
        const head = this.domPoint(lines, model.head)
        if (!anchor || !head) return
        selection.setBaseAndExtent(anchor[0], anchor[1], head[0], head[1])
        revealCaret(host)
    }

    private selection(mutate: (model: LineEditor) => boolean): boolean {
        const model = this.readModel()
        if (!model) return false
        if (!mutate(model)) return false
        this.syncLineSelection(model)
        this.render(model)
        return true
    }

    // ----------------------------------------------------------- motions

    /** The caret's viewport rect, or null without layout. Used to tell a real
     * visual-line move from selection.modify clamping at a line edge. */
    private caretRect(): DOMRect | null {
        const host = this.host()
        const selection = host.ownerDocument.getSelection()
        if (!selection?.focusNode) return null
        const range = host.ownerDocument.createRange()
        range.setStart(selection.focusNode, selection.focusOffset)
        range.collapse(true)
        if (typeof range.getBoundingClientRect !== "function") return null
        const rect = range.getBoundingClientRect()
        if (!rect || (!rect.height && !rect.width && !rect.top && !rect.left))
            return null
        return rect
    }

    /** Move by rendered lines inside the block, as the browser's own j/k do;
     * the site boundary key crosses blocks when the browser cannot. */
    private lineMove(direction: "forward" | "backward", extend: boolean): boolean {
        const host = this.host()
        const selection = host.ownerDocument.getSelection()
        if (!selection?.anchorNode || !host.contains(selection.anchorNode))
            return false
        if (extend) {
            const focus = selection.focusNode
            const focusOffset = selection.focusOffset
            selection.modify("extend", direction, "line")
            if (!selection.focusNode || !host.contains(selection.focusNode)) {
                if (focus) selection.setBaseAndExtent(focus, focusOffset, focus, focusOffset)
                return false
            }
            revealCaret(host)
            return true
        }
        const node = selection.anchorNode
        const offset = selection.anchorOffset
        const focus = selection.focusNode
        const focusOffset = selection.focusOffset
        const before = this.caretRect()
        selection.modify("move", direction, "line")
        if (!selection.anchorNode || !host.contains(selection.anchorNode)) {
            selection.setBaseAndExtent(node, offset, node, offset)
            return false
        }
        const unchanged =
            selection.anchorNode === node && selection.anchorOffset === offset &&
            selection.focusNode === focus && selection.focusOffset === focusOffset
        const after = this.caretRect()
        const sameLine = !!before && !!after &&
            Math.abs(before.top - after.top) < 1 &&
            Math.abs(before.bottom - after.bottom) < 1
        if (unchanged) {
            selection.setBaseAndExtent(node, offset, node, offset)
            return false
        }
        if (sameLine && before) {
            // selection.modify("line") clamps at a wrapped line's edge; step
            // one character into the neighbouring visual line.
            selection.modify("move", direction, "character")
            if (!selection.anchorNode || !host.contains(selection.anchorNode)) {
                selection.setBaseAndExtent(node, offset, node, offset)
                return false
            }
            const stepped = this.caretRect()
            if (stepped &&
                (Math.abs(before.top - stepped.top) >= 1 ||
                    Math.abs(before.bottom - stepped.bottom) >= 1)) {
                revealCaret(host)
                return true
            }
            selection.setBaseAndExtent(node, offset, node, offset)
            return false
        }
        revealCaret(host)
        return true
    }

    /** The block-local hot path: one O(block) caret read and one selection
     * write, with no whole-document line table. Returns null when the motion
     * needs the document projection (line moves, line selections, counts). */
    private blockMove(
        motion: Motion,
        count: number,
        extend: boolean,
    ): boolean | null {
        if (count !== 1 || this.lineSelection) return null
        const host = this.host()
        const model = blockCaret(host)
        if (!model) return null

        if (typeof motion !== "object") {
            const semantic = semanticKeyForMotion(motion)
            if (semantic && dispatchPreferredSiteKey(host, semantic)) return true
            const sitePoint = siteMotionTarget(host, model, motion)
            if (sitePoint) {
                if (!setSiteCaret(host, sitePoint)) return null
                this.lineSelection = null
                revealCaret(host)
                return true
            }
        }

        let target: BlockPoint | null = null
        if (motion === "forward_char" || motion === "backward_char") {
            const [start, end] = lineBounds(model.text, model.textOffset)
            const offset = motion === "forward_char"
                ? Math.min(end, model.textOffset + 1)
                : Math.max(start, model.textOffset - 1)
            if (offset !== model.textOffset)
                target = { block: model.block, offset }
        } else if (motion === "forward_word" || motion === "backward_word") {
            target = blockWordStartTarget(
                host,
                model,
                motion === "forward_word" ? "forward" : "backward",
                false,
            )
        } else if (typeof motion === "object") {
            const offset = vimFindTarget(
                model.text,
                model.textOffset,
                motion.find,
                motion.kind,
                motion.repeat,
            )
            if (offset === null) return false
            target = { block: model.block, offset }
        } else {
            target = blockMotionTarget(host, model, motion)
        }
        if (!target) return null

        if (extend) {
            const selection = host.ownerDocument.getSelection()
            if (!selection?.anchorNode) return null
            const [node, offset] = blockPointToDom(target.block, target.offset)
            if (!node || !host.contains(node)) return null
            selection.setBaseAndExtent(
                selection.anchorNode,
                selection.anchorOffset,
                node,
                offset,
            )
        } else if (!setBlockCaret(host, target)) {
            return null
        }
        this.lineSelection = null
        revealCaret(host)
        return true
    }

    /** The block-local word-object path, shared by iw/aw/cw. */
    private blockSelectWord(
        object: TextObject,
        around: boolean,
        change: boolean,
    ): boolean | null {
        const host = this.host()
        const model = blockCaret(host)
        if (!model) return null
        const selection = host.ownerDocument.getSelection()
        if (!selection) return null
        let bounds: [number, number] | null = null
        if (change && object === "word") {
            const end = changeWordTarget(model.text, model.textOffset)
            bounds = end === model.textOffset
                ? null
                : [model.textOffset, end]
        } else {
            bounds = wordTextBounds(
                model.text,
                model.textOffset,
                around,
                object === "big_word",
                !selection.isCollapsed,
            )
        }
        if (!bounds) return false
        const [startNode, startOffset] = blockPointToDom(model.block, bounds[0])
        const [endNode, endOffset] = blockPointToDom(model.block, bounds[1])
        if (!startNode || !endNode ||
            !host.contains(startNode) || !host.contains(endNode)) return false
        selection.setBaseAndExtent(startNode, startOffset, endNode, endOffset)
        this.lineSelection = null
        revealCaret(host)
        return true
    }

    move(motion: Motion, count: number, extend: boolean): boolean {
        if (motion === "next_line" || motion === "previous_line") {
            const direction = motion === "next_line" ? "forward" : "backward"
            let moved = false
            for (let index = 0; index < Math.max(1, count); index++) {
                if (this.lineMove(direction, extend)) moved = true
                else if (dispatchSiteBoundaryKey(this.host(), direction)) moved = true
                else break
            }
            // Layout-free realms (jsdom) and editors whose selection.modify
            // is unavailable: fall back to the shared line model.
            return moved || this.selection(model => model.move(motion, count, extend))
        }
        const fast = this.blockMove(motion, count, extend)
        if (fast !== null) return fast
        return this.selection(model => model.move(motion, count, extend))
    }

    selectObject(object: TextObject, around: boolean, change?: boolean): boolean {
        if (object === "word" || object === "big_word") {
            const fast = this.blockSelectWord(object, around, !!change)
            if (fast !== null) return fast
        }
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

    collapseSelection(to: "start" | "end"): boolean {
        return this.selection(model => model.collapseSelection(to))
    }

    // ------------------------------------------------------------- edits

    private setCaret(lines: EditorLine[], point: Point): void {
        const host = this.host()
        const selection = host.ownerDocument.getSelection()
        const at = this.domPoint(lines, point)
        if (!selection || !at) return
        selection.setBaseAndExtent(at[0], at[1], at[0], at[1])
        this.lineSelection = null
        revealCaret(host)
    }

    /** Put the caret at a whole-document offset read from the current DOM. */
    private caretAtOffset(offset: number): void {
        const host = this.host()
        const lines = editorLines(host)
        const texts = lines.map(line => line.text)
        const starts = lineStarts(texts)
        const length = texts.join("\n").length
        const at = pointAt(texts, starts, Math.max(0, Math.min(offset, length)))
        this.setCaret(lines, at)
    }

    private caretAtLine(index: number): void {
        const host = this.host()
        const lines = editorLines(host)
        if (!lines.length) return
        const at = Math.max(0, Math.min(index, lines.length - 1))
        this.setCaret(lines, { line: at, column: 0 })
    }

    /** Replace a projected char range through the page-first cascade. */
    private async replaceRange(
        from: Point,
        to: Point,
        text: string,
    ): Promise<boolean> {
        const host = this.host()
        const start = this.domPoint(this.linesCache, from)
        const end = this.domPoint(this.linesCache, to)
        const selection = host.ownerDocument.getSelection()
        if (!start || !end || !selection) return false
        selection.setBaseAndExtent(start[0], start[1], end[0], end[1])
        if (text) {
            const site = siteInsertText(host, text)
            if (site !== null) return await site
            try {
                if (host.ownerDocument.execCommand("insertText", false, text))
                    return true
            } catch (_) {
                // Fall through to the accessibility channel.
            }
            return await dispatchSyntheticInsert(host, text)
        }
        return await deleteRichSelection(
            host,
            () => host.ownerDocument.execCommand("delete"),
            siteSettleMs(host),
        )
    }

    /** Remove whole line units, preferring the page's own line-delete hook. */
    private async deleteLines(first: number, last: number): Promise<boolean> {
        const host = this.host()
        const lines = this.linesCache
        const firstLine = lines[first]
        const lastLine = lines[last]
        if (!firstLine || !lastLine) return false
        this.setCaret(lines, { line: first, column: 0 })
        const site = siteDeleteLine(host)
        if (site !== null) return await site
        const firstUnit = lineUnitFor(firstLine.block)
        const lastUnit = lineUnitFor(lastLine.block)
        const selection = host.ownerDocument.getSelection()
        if (!selection) return false
        const parent = firstUnit.parentNode
        if (parent && parent === lastUnit.parentNode) {
            const start = Array.prototype.indexOf.call(parent.childNodes, firstUnit)
            const end = Array.prototype.indexOf.call(parent.childNodes, lastUnit)
            if (start < 0 || end < start) return false
            selection.setBaseAndExtent(parent, start, parent, end + 1)
        } else {
            const [startNode, startOffset] = blockBoundary(firstLine.block, false)
            const [endNode, endOffset] = unitContentEnd(lastUnit)
            if (!startNode || !endNode) return false
            const range = host.ownerDocument.createRange()
            range.setStart(startNode, startOffset)
            range.setEnd(endNode, endOffset)
            selection.removeAllRanges()
            selection.addRange(range)
        }
        return await deleteRichSelection(
            host,
            () => host.ownerDocument.execCommand("delete"),
            siteSettleMs(host),
        )
    }

    async deleteChars(count: number): Promise<EditResult> {
        const model = this.readModel()
        if (!model) return REJECTED
        const caret = model.offset(model.caret)
        const [, lineEnd] = lineBounds(model.text(), caret)
        const to = Math.min(lineEnd, caret + Math.max(1, count))
        if (to <= caret) return REJECTED
        const removed = model.text().slice(caret, to)
        if (!await this.replaceRange(model.point(caret), model.point(to), ""))
            return REJECTED
        this.caretAtOffset(caret)
        return { ...OK, text: removed }
    }

    async deleteToLineEnd(): Promise<EditResult> {
        const model = this.readModel()
        if (!model) return REJECTED
        const caret = model.offset(model.caret)
        const [, lineEnd] = lineBounds(model.text(), caret)
        if (lineEnd <= caret) return REJECTED
        const removed = model.text().slice(caret, lineEnd)
        if (!await this.replaceRange(
            model.point(caret),
            model.point(lineEnd),
            "",
        )) return REJECTED
        this.caretAtOffset(caret)
        return { ...OK, text: removed }
    }

    async replaceChar(char: string, count: number): Promise<EditResult> {
        const model = this.readModel()
        if (!model) return REJECTED
        const caret = model.offset(model.caret)
        const [, lineEnd] = lineBounds(model.text(), caret)
        const to = Math.min(lineEnd, caret + Math.max(1, count))
        if (to <= caret) return REJECTED
        const inserted = char.repeat(to - caret)
        if (!await this.replaceRange(
            model.point(caret),
            model.point(to),
            inserted,
        )) return REJECTED
        this.caretAtOffset(caret + inserted.length)
        return OK
    }

    async deleteSelection(linewise: boolean): Promise<EditResult> {
        const model = this.readModel()
        if (!model) return REJECTED
        const shape = model.selectionShape()
        if (shape === "none") return REJECTED
        const removed = model.selectionText() ?? ""
        if (linewise || shape === "line") {
            const first = Math.min(model.anchor.line, model.head.line)
            const last = Math.max(model.anchor.line, model.head.line)
            if (!await this.deleteLines(first, last)) return REJECTED
            this.caretAtLine(first)
            return { ...OK, text: removed }
        }
        const { first, last } = ordered(model.anchor, model.head)
        const start = model.offset(first)
        if (!await this.replaceRange(first, last, "")) return REJECTED
        this.caretAtOffset(start)
        return { ...OK, text: removed }
    }

    async replaceSelection(text: string): Promise<EditResult> {
        const model = this.readModel()
        if (!model) return REJECTED
        if (model.selectionShape() === "none") return REJECTED
        if (model.selectionKind === "line") {
            const first = Math.min(model.anchor.line, model.head.line)
            const last = Math.max(model.anchor.line, model.head.line)
            const replacement = text.replace(/\n$/, "")
                .split("\n")
                .filter((_, index, lines) => lines.length > 1 || index === 0)
            if (!await this.deleteLines(first, last)) return REJECTED
            if (replacement.some(line => line.length)) {
                if (!await this.insertLines(first, replacement)) return REJECTED
            } else {
                this.caretAtLine(first)
            }
            return OK
        }
        const { first, last } = ordered(model.anchor, model.head)
        const start = model.offset(first)
        if (!await this.replaceRange(first, last, text)) return REJECTED
        this.caretAtOffset(start + text.length)
        return OK
    }

    async deleteLine(count: number): Promise<EditResult> {
        const model = this.readModel()
        if (!model) return REJECTED
        const first = model.caret.line
        const last = Math.min(
            this.linesCache.length - 1,
            first + Math.max(1, count) - 1,
        )
        const removed = this.linesCache.slice(first, last + 1)
            .map(line => line.text + "\n")
            .join("")
        if (!await this.deleteLines(first, last)) return REJECTED
        this.caretAtLine(first)
        return { ...OK, text: removed }
    }

    async clearLine(): Promise<EditResult> {
        const model = this.readModel()
        if (!model) return REJECTED
        const line = this.linesCache[model.caret.line]
        if (!line) return REJECTED
        const host = this.host()
        const selection = host.ownerDocument.getSelection()
        if (!selection) return REJECTED
        if (line.text) {
            if (line.wholeBlock &&
                line.block.querySelector('[contenteditable="false"]')) {
                selection.selectAllChildren(line.block)
            } else {
                const start = lineContentStart(line)
                const end = lineContentEnd(line)
                if (!start[0] || !end[0]) return REJECTED
                selection.setBaseAndExtent(start[0], start[1], end[0], end[1])
            }
            const site = siteReplaceText(host, "")
            let changed = false
            if (site !== null) changed = await site
            else {
                try {
                    changed = host.ownerDocument.execCommand(
                        "insertText",
                        false,
                        "",
                    )
                } catch (_) {
                    changed = false
                }
            }
            if (!changed) return REJECTED
        }
        this.caretAtLine(model.caret.line)
        return { ...OK, text: line.text + "\n" }
    }

    async openLine(where: "above" | "below"): Promise<EditResult> {
        const model = this.readModel()
        if (!model) return REJECTED
        const opened = await openLineRich(this.host(), where === "above")
        return opened ? OK : REJECTED
    }

    /** Insert whole lines at `index` through the page's open-line channel. */
    private async insertLines(
        index: number,
        replacement: string[],
    ): Promise<boolean> {
        if (!replacement.length) return true
        const host = this.host()
        const current = editorLines(host)
        const target = Math.max(0, Math.min(index, current.length))
        if (target < current.length) {
            this.setCaret(current, { line: target, column: 0 })
            if (!(await this.openLine("above")).ok) return false
        } else {
            const last = current.length - 1
            this.setCaret(current, {
                line: last,
                column: current[last].text.length,
            })
            if (!(await this.openLine("below")).ok) return false
        }
        for (let line = 0; line < replacement.length; line++) {
            if (replacement[line]) {
                const model = this.readModel()
                if (!model) return false
                if (!await this.replaceRange(
                    model.caret,
                    model.caret,
                    replacement[line],
                )) return false
            }
            if (line < replacement.length - 1) {
                if (!(await this.openLine("below")).ok) return false
            }
        }
        this.caretAtLine(target)
        return true
    }

    async put(
        text: string,
        linewise: boolean,
        after: boolean,
    ): Promise<EditResult> {
        const model = this.readModel()
        if (!model) return REJECTED
        if (!linewise) {
            const caret = model.offset(model.caret)
            if (!await this.replaceRange(model.caret, model.caret, text))
                return REJECTED
            this.caretAtOffset(caret + text.length)
            return OK
        }
        const replacement = text.replace(/\n$/, "").split("\n")
        const index = model.caret.line + (after ? 1 : 0)
        if (!await this.insertLines(index, replacement)) return REJECTED
        this.caretAtLine(index)
        return OK
    }

    indent(_shift: 1 | -1, _linewise: boolean): Promise<EditResult> {
        return Promise.resolve(UNSUPPORTED)
    }

    async undo(): Promise<boolean> {
        return this.terminal("undo")
    }

    async redo(): Promise<boolean> {
        return this.terminal("redo")
    }

    private terminal(command: "undo" | "redo"): boolean {
        try {
            return this.host().ownerDocument.execCommand(command)
        } catch (_) {
            return false
        }
    }

    async promoteSoftLine(): Promise<boolean> {
        return promoteSoftLineHelper(this.host())
    }

    // ------------------------------------------------------------ search

    search(query: string, direction: "forward" | "backward"): boolean {
        return this.selection(model => model.search(query, direction))
    }

    searchWord(direction: "forward" | "backward"): boolean {
        return this.selection(model => model.searchWord(direction))
    }

    // -------------------------------------------- read-only observations

    selectionText(): string | null {
        if (this.lineSelection) {
            const lines = this.linesCache
            if (!lines.length && !this.readModel()) return null
            const first = Math.min(
                this.lineSelection.anchor,
                this.lineSelection.head,
            )
            const last = Math.max(
                this.lineSelection.anchor,
                this.lineSelection.head,
            )
            return this.linesCache.slice(first, last + 1)
                .map(line => line.text + "\n")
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
            if (line) return line.text
        }
        return this.readModel()?.caretLineText() ?? ""
    }

    // ---------------------------------------------------------- terminal

    focus(): void {
        this.host().focus()
    }

    reveal(): void {
        revealCaret(this.host())
    }
}
