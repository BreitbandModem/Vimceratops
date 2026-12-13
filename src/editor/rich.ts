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
    blockPointToDomBefore,
    blockWordStartTarget,
    caretEditor,
    buildBlockText,
    blockLines,
    clearEmptyInlineMarks,
    editorBlocks,
    editorLineAtCaret,
    firstEditorBlock,
    editorLines,
    lastEditorBlock,
    lineContentEnd,
    lineContentStart,
    lineIndexAt,
    lineTextEnd,
    lineTextStart,
    lineUnitFor,
    lineWiseEnd,
    lineWiseStart,
    setBlockCaret,
    unitContentEnd,
} from "../vim/dom/model"
import {
    changeWordTarget,
    lineBounds,
    vimFindTarget,
    wordTextBounds,
} from "../vim/text"
import {
    deleteRichSelection,
    dispatchHistoryKey,
    dispatchListIndentKey,
    dispatchSyntheticInsert,
} from "../vim/dom/keys"
import {
    dispatchPreferredSiteKey,
    dispatchSiteBoundaryKey,
    setSiteCaret,
    siteDeleteLine,
    siteInsertText,
    siteMotionTarget,
    siteHistory,
    siteKeyOnly,
    siteLineBlocks,
    siteReplaceText,
    siteSettleMs,
} from "../vim/sites/policies"
import { semanticKeyForMotion } from "../vim/sites/keys"
import { promoteSoftLine as promoteSoftLineHelper } from "./rich_soft_line"
import {
    openLineRich,
    putRichLinewise,
    selectUnitContent,
} from "./rich_dom"
import {
    visual_around_paragraph,
    visual_inside_paragraph,
    visualBackticksAfterCaret,
    visualBackticksOnCaret,
} from "./rich_objects"
import { revealCaret } from "../vim/reveal"
import { lineStarts, offsetAt, ordered, pointAt } from "./textdoc"

const UNSUPPORTED: EditResult = { ok: false, reason: "unsupported" }
const REJECTED: EditResult = { ok: false, reason: "rejected" }
const OK = { ok: true } as const

interface LineSelectionState {
    anchor: number
    head: number
    reversed: boolean
}

/** The stable editing root for line state. A multi-root page (Notion) can
 * move the resolved target from one leaf to its wrapper between commands, so
 * the selection is keyed by the shared scope, not by either leaf. */
function selectionRoot(element: HTMLElement): HTMLElement {
    const editable = element.closest<HTMLElement>('[contenteditable="true"]')
        ?? element
    const block = editable.closest<HTMLElement>("[data-block-id]")
    const scope = block?.parentElement
    if (scope && scope !== editable &&
        scope.getAttribute("contenteditable") !== "false" &&
        scope.querySelectorAll("[data-block-id]").length > 1)
        return scope
    return editable
}

/** Editable leaves under separate block wrappers (Notion's multi-root
 * shape), or null for an ordinary single contenteditable root. */
function multiRootBlocks(root: HTMLElement): HTMLElement[] | null {
    const leaves = Array.from(
        root.querySelectorAll<HTMLElement>('[contenteditable="true"]'),
    ).filter(leaf => !leaf.querySelector('[contenteditable="true"]'))
    const units = leaves.filter(leaf => !!leaf.closest("[data-block-id]"))
    return units.length ? units : null
}

/** The pill containing the whole selection, if the selection stays inside
 * one inline token. Token editors ignore a delete for such a selection, so
 * the atom itself must go through their native channel. */
function selectedAtom(element: HTMLElement, range: Range): HTMLElement | null {
    let node: Node | null = range.commonAncestorContainer
    while (node && node !== element) {
        if (node.nodeType === Node.ELEMENT_NODE) {
            const atom = node as HTMLElement
            if (atom.getAttribute("role") === "listitem" &&
                atom.querySelector('[contenteditable="false"]') &&
                atom.contains(range.startContainer) &&
                atom.contains(range.endContainer)) {
                const value = buildBlockText(atom).text
                if (/[\s"]/.test(value)) return atom
                const segments = buildBlockText(atom).segments
                    .filter(segment => !segment.isBreak && segment.length > 0)
                const first = segments[0]
                const last = segments[segments.length - 1]
                if (!first || !last) return null
                const visible = element.ownerDocument.createRange()
                visible.setStart(first.node, 0)
                visible.setEnd(last.node, last.length)
                if (range.compareBoundaryPoints(
                        Range.START_TO_START, visible) <= 0 &&
                    range.compareBoundaryPoints(
                        Range.END_TO_END, visible) >= 0)
                    return atom
            }
        }
        node = node.parentNode
    }
    return null
}

const activeLineSelections = new WeakMap<HTMLElement, LineSelectionState>()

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

    /** Whole-line selections have no text-level caret; remember the lines. */
    private get lineSelection(): LineSelectionState | null {
        return activeLineSelections.get(this.root) ?? null
    }

    private set lineSelection(value: LineSelectionState | null) {
        if (value) activeLineSelections.set(this.root, value)
        else activeLineSelections.delete(this.root)
    }
    private linesCache: EditorLine[] = []

    /** Docs' accessibility mirror reads the page's selection as character
     * offsets; line endpoints must stay text nodes, never element-level. */
    private readonly keyOnly: boolean
    /** A multi-root editor (Notion) can refuse an element-level range around
     * its only editable leaf; a single line then needs text endpoints. */
    private readonly multiRoot: boolean
    private readonly root: HTMLElement
    private readonly lineBlocks: HTMLElement[] | null

    constructor(private readonly element: HTMLElement) {
        this.keyOnly = siteKeyOnly(element)
        this.root = selectionRoot(element)
        this.lineBlocks = siteLineBlocks(element) ??
            multiRootBlocks(this.root)
        this.multiRoot = !!this.lineBlocks
    }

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
            let lines: EditorLine[]
            let baseIndex = 0
            if (this.multiRoot) {
                // Notion's leaves are separate editing hosts; the line model
                // spans every rendered block, not only the focused leaf.
                const blocks = this.lineBlocks
                const caret = blockCaret(host)
                if (!blocks?.length) return null
                lines = blocks.flatMap(block => blockLines(block))
                if (caret) {
                    baseIndex = lineIndexAt(
                        lines, caret.block, caret.textOffset)
                    if (baseIndex < 0) {
                        if (!this.lineSelection) return null
                        baseIndex = this.lineSelection.head
                    }
                } else if (this.lineSelection) {
                    // Between block moves the focus can sit on a block
                    // wrapper, where blockCaret has no leaf; the line state
                    // already knows the focus line.
                    baseIndex = this.lineSelection.head
                } else {
                    return null
                }
            } else {
                const at = editorLineAtCaret(host)
                if (!at) return null
                lines = at.lines
                baseIndex = at.index
            }
            this.linesCache = lines
            const caret = blockCaret(host)
            let caretPoint: Point = { line: baseIndex, column: 0 }
            if (caret) {
                const line = lines[baseIndex]
                caretPoint = {
                    line: baseIndex,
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

    private domPoint(lines: EditorLine[], point: Point): [Node, number] | null {
        const line = lines[Math.max(0, Math.min(point.line, lines.length - 1))]
        if (!line) return null
        const column = Math.max(0, Math.min(point.column, line.text.length))
        const [node, offset] = blockPointToDom(line.block, line.start + column)
        return node ? [node, offset] : null
    }

    private domPointBefore(lines: EditorLine[], point: Point): [Node, number] | null {
        const line = lines[Math.max(0, Math.min(point.line, lines.length - 1))]
        if (!line) return null
        const column = Math.max(0, Math.min(point.column, line.text.length))
        const [node, offset] = blockPointToDomBefore(
            line.block,
            line.start + column,
        )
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
            // Whole blocks select structurally between their parent's
            // children, so the e2e matrix sees the same element-level range
            // the old line lane wrote; soft lines select their text.
            const boundary = (block: HTMLElement, after: boolean): [Node, number] => {
                const parent = block.parentNode ?? host
                const index = Array.prototype.indexOf.call(parent.childNodes, block)
                return [parent, index + (after ? 1 : 0)]
            }
            const textLine = this.multiRoot && first === last &&
                firstLine.wholeBlock
            const start = this.keyOnly
                ? lineTextStart(firstLine)
                : textLine
                    ? lineContentStart(firstLine)
                    : firstLine.wholeBlock
                        ? boundary(firstLine.block, false)
                        : lineWiseStart(firstLine)
            const end = this.keyOnly
                ? lineTextEnd(lastLine)
                : textLine
                    ? lineContentEnd(lastLine)
                    : lastLine.wholeBlock
                        ? boundary(lastLine.block, true)
                        : lineWiseEnd(lastLine)
            const inside = (node: Node) =>
                node === this.root || this.root.contains(node)
            if (start[0] && end[0] &&
                inside(start[0]) && inside(end[0])) {
                const backward =
                    this.lineSelection.head < this.lineSelection.anchor ||
                    (this.lineSelection.head === this.lineSelection.anchor &&
                        this.lineSelection.reversed)
                if (backward)
                    selection.setBaseAndExtent(end[0], end[1], start[0], start[1])
                else
                    selection.setBaseAndExtent(start[0], start[1], end[0], end[1])
                revealCaret(host)
                return
            }
        }
        const anchorOffset = model.offset(model.anchor)
        const headOffset = model.offset(model.head)
        const collapsed = anchorOffset === headOffset
        const anchor = collapsed || anchorOffset < headOffset
            ? this.domPoint(lines, model.anchor)
            : this.domPointBefore(lines, model.anchor)
        const head = collapsed || headOffset < anchorOffset
            ? this.domPoint(lines, model.head)
            : this.domPointBefore(lines, model.head)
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
            // Extending forward ends on the preceding text node at an inline
            // boundary, so the selection does not swallow the next mark's
            // leading character.
            const [node, offset] = target.offset > model.textOffset
                ? blockPointToDomBefore(target.block, target.offset)
                : blockPointToDom(target.block, target.offset)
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
        // A line selection lives in the shared model; the browser's
        // selection.modify cannot move its focus line.
        if (this.lineSelection)
            return this.selection(model => model.move(motion, count, extend))
        // An operator's find range is inclusive/exclusive, which the
        // block-local move does not model.
        if (typeof motion === "object" && motion.operator)
            return this.selection(model => model.move(motion, count, extend))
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
        const host = this.host()
        if (object === "paragraph") {
            // Paragraphs are structural: block boundaries and blank lines
            // both delimit them. Reuse the proven rich selection recipe.
            const selected = change
                ? around
                    ? visual_inside_paragraph(host, false, this.keyOnly)
                    : visual_inside_paragraph(host, true, this.keyOnly)
                : around
                    ? visual_around_paragraph(host, false, this.keyOnly)
                    : visual_inside_paragraph(host, false, this.keyOnly)
            if (selected) this.lineSelection = null
            return selected
        }
        if (object === "code_span") {
            // Jira renders `text` as <code> or span.code: the element itself
            // is the span. A literal pair on the line wins over a code span
            // further along, as in the old visual lane.
            if (visualBackticksOnCaret(host, around)) {
                this.lineSelection = null
                return true
            }
            if (this.selection(
                model => model.selectObject("backticks", around)))
                return true
            if (visualBackticksAfterCaret(host, around)) {
                this.lineSelection = null
                return true
            }
            return false
        }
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

    collapseSelection(to: "start" | "end" | "focus"): boolean {
        return this.selection(model => model.collapseSelection(to))
    }

    saveSelection(): unknown {
        const host = this.host()
        const selection = host.ownerDocument.getSelection()
        const range = selection?.rangeCount
            ? selection.getRangeAt(0).cloneRange()
            : null
        return {
            range,
            lineSelection: this.lineSelection ? { ...this.lineSelection } : null,
        }
    }

    restoreSelection(snapshot: unknown): boolean {
        if (!snapshot || typeof snapshot !== "object") return false
        const saved = snapshot as {
            range: Range | null
            lineSelection: LineSelectionState | null
        }
        this.lineSelection = saved.lineSelection
        const host = this.host()
        const selection = host.ownerDocument.getSelection()
        if (!selection) return false
        if (saved.range &&
            saved.range.startContainer.isConnected &&
            saved.range.endContainer.isConnected &&
            host.contains(saved.range.startContainer) &&
            host.contains(saved.range.endContainer)) {
            selection.setBaseAndExtent(
                saved.range.startContainer,
                saved.range.startOffset,
                saved.range.endContainer,
                saved.range.endOffset,
            )
            return true
        }
        return false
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
        const same = from.line === to.line && from.column === to.column
        const end = same
            ? this.domPoint(this.linesCache, to)
            : this.domPointBefore(this.linesCache, to)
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
            () => host.ownerDocument.execCommand("insertText", false, ""),
            siteSettleMs(host),
        )
    }

    /** Remove whole line units, preferring the page's own line-delete hook.
     * A visual delete uses the insert-empty channel so inline marks around
     * the emptied text survive, as the old visual lane did; dd uses delete. */
    private async deleteLines(
        first: number,
        last: number,
        empty: "delete" | "insert" = "delete",
    ): Promise<boolean> {
        const host = this.host()
        const lines = this.linesCache
        const firstLine = lines[first]
        const lastLine = lines[last]
        if (!firstLine || !lastLine) return false
        this.setCaret(lines, { line: first, column: 0 })
        // The page's own line-delete key removes one unit; a multi-line
        // range or a visual delete needs the structural channel.
        if (first === last && empty === "delete") {
            const site = siteDeleteLine(host)
            if (site !== null) return await site
        }
        const firstUnit = lineUnitFor(firstLine.block)
        const lastUnit = lineUnitFor(lastLine.block)
        const selection = host.ownerDocument.getSelection()
        if (!selection) return false
        if (empty === "insert") {
            // Visual-line delete selects whole blocks between their parent's
            // children, then removes emptied leftovers in the caller.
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
        } else {
            // dd removes a whole unit through the block-level recipe: from
            // the preceding unit's end (or the next unit's start) so the
            // page's own Backspace sees one contiguous structural range.
            const previous = firstUnit.previousElementSibling as HTMLElement | null
            const next = lastUnit.nextElementSibling as HTMLElement | null
            const range = host.ownerDocument.createRange()
            if (previous) {
                const [startNode, startOffset] =
                    blockBoundary(lastEditorBlock(previous), true)
                const [endNode, endOffset] = unitContentEnd(lastUnit)
                range.setStart(startNode, startOffset)
                range.setEnd(endNode, endOffset)
            } else if (next) {
                const [startNode, startOffset] =
                    blockBoundary(firstLine.block, false)
                const [endNode, endOffset] =
                    blockBoundary(firstEditorBlock(next), false)
                range.setStart(startNode, startOffset)
                range.setEnd(endNode, endOffset)
            } else {
                range.selectNodeContents(firstUnit)
            }
            selection.removeAllRanges()
            selection.addRange(range)
        }
        return await deleteRichSelection(
            host,
            () => empty === "insert"
                ? host.ownerDocument.execCommand("insertText", false, "")
                : host.ownerDocument.execCommand("delete"),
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
        if (this.keyOnly) {
            // Docs reads the real selection; give it the page's own replace
            // channel rather than editing the hidden mirror value.
            const host = this.host()
            const start = this.domPoint(this.linesCache, model.point(caret))
            const end = this.domPoint(this.linesCache, model.point(to))
            const selection = host.ownerDocument.getSelection()
            if (!start || !end || !selection) return REJECTED
            selection.setBaseAndExtent(start[0], start[1], end[0], end[1])
            const site = siteReplaceText(host, inserted)
            if (site !== null) {
                if (!await site) return REJECTED
            } else {
                try {
                    if (!host.ownerDocument.execCommand(
                        "insertText", false, inserted,
                    )) return REJECTED
                } catch (_) {
                    return REJECTED
                }
            }
            return OK
        }
        if (!await this.replaceRange(
            model.point(caret),
            model.point(to),
            inserted,
        )) return REJECTED
        this.caretAtOffset(caret + inserted.length)
        return OK
    }

    async deleteSelection(
        linewise: boolean,
        keepCaret = false,
    ): Promise<EditResult> {
        const model = this.readModel()
        if (!model) return REJECTED
        const shape = model.selectionShape()
        if (shape === "none") return REJECTED
        const removed = model.selectionText() ?? ""
        if (linewise || shape === "line") {
            const first = Math.min(model.anchor.line, model.head.line)
            const last = Math.max(model.anchor.line, model.head.line)
            const host = this.host()
            const selectedBlocks = this.linesCache
                .slice(first, last + 1)
                .map(line => line.block)
            const selection = host.ownerDocument.getSelection()
            const range = selection?.rangeCount
                ? selection.getRangeAt(0)
                : null
            const live = !!range && !range.collapsed &&
                host.contains(range.startContainer) &&
                host.contains(range.endContainer)
            const deleted = live
                ? await deleteRichSelection(
                    host,
                    () => host.ownerDocument.execCommand(
                        "insertText", false, "",
                    ),
                    siteSettleMs(host),
                )
                : await this.deleteLines(first, last, "insert")
            if (!deleted) return REJECTED
            // A model-owned editor can leave an emptied block behind after
            // a linewise delete. Vim removes the line, not just its text;
            // drop selected blocks that survived empty and keep one.
            const blocks = editorBlocks(host)
            for (const block of selectedBlocks) {
                if (blocks.length <= 1) break
                if (!block.isConnected || !blocks.includes(block)) continue
                if (buildBlockText(block).text) continue
                block.remove()
                blocks.splice(blocks.indexOf(block), 1)
            }
            this.caretAtLine(first)
            return { ...OK, text: removed }
        }
        const { first, last } = ordered(model.anchor, model.head)
        const start = model.offset(first)
        // Delete the live DOM range: it keeps element-level selections (a
        // code span, a whole block) and inline marks exactly as the old
        // visual lane did.
        const host = this.host()
        const selection = host.ownerDocument.getSelection()
        const range = selection?.rangeCount ? selection.getRangeAt(0) : null
        if (!range || range.collapsed ||
            !host.contains(range.startContainer) ||
            !host.contains(range.endContainer)) {
            if (!await this.replaceRange(first, last, "")) return REJECTED
            this.caretAtOffset(start)
            return { ...OK, text: removed }
        }
        const atom = selectedAtom(host, range)
        if (atom) {
            // Token editors can consume a delete for a whole-token selection
            // without editing. Delete the token through their own channel.
            const html = host.innerHTML
            host.ownerDocument.execCommand("insertText", false, "")
            if (host.innerHTML === html)
                host.ownerDocument.execCommand("delete")
            if (atom.isConnected && !buildBlockText(atom).text) {
                const whole = host.ownerDocument.createRange()
                whole.selectNode(atom)
                selection.removeAllRanges()
                selection.addRange(whole)
                if (!host.ownerDocument.execCommand("delete"))
                    atom.remove()
            }
            const deleted = host.innerHTML !== html || !atom.isConnected ||
                !buildBlockText(atom).text
            return deleted ? { ...OK, text: removed } : REJECTED
        }
        const before = blockCaretAt(
            host, range.startContainer, range.startOffset)
        // Prefer the exact point the change started at. At a text node's
        // start, keep the parent-level boundary so the replacement takes no
        // inline mark.
        let preferred: { node: Node; offset: number } | null = null
        if (range.startContainer.nodeType === Node.TEXT_NODE) {
            const node = range.startContainer as Text
            if (range.startOffset > 0)
                preferred = { node, offset: range.startOffset }
            else if (node.parentNode)
                preferred = {
                    node: node.parentNode,
                    offset: Array.prototype.indexOf.call(
                        node.parentNode.childNodes, node),
                }
        }
        const deleted = await deleteRichSelection(
            host,
            () => host.ownerDocument.execCommand("insertText", false, ""),
            siteSettleMs(host),
        )
        if (!deleted) return REJECTED
        if (!keepCaret) return { ...OK, text: removed }
        if (preferred && preferred.node.isConnected &&
            host.contains(preferred.node)) {
            let node = preferred.node
            let offset = preferred.offset
            if (node.nodeType === Node.TEXT_NODE) {
                offset = Math.min(offset, (node as Text).length)
            } else {
                offset = Math.min(offset, node.childNodes.length)
                const child = node.childNodes[offset]
                if (child?.nodeType === Node.TEXT_NODE &&
                    (child as Text).length > 0) {
                    node = child
                    offset = 0
                }
            }
            selection?.setBaseAndExtent(node, offset, node, offset)
            return { ...OK, text: removed }
        }
        if (before && before.block.isConnected && host.contains(before.block)) {
            const caret = blockCaret(host)
            if (!(caret && caret.block === before.block &&
                caret.textOffset === before.textOffset))
                setBlockCaret(host, {
                    block: before.block,
                    offset: before.textOffset,
                })
        } else {
            this.caretAtOffset(start)
        }
        return { ...OK, text: removed }
    }

    /** Insert at the live selection through the page-first channel. */
    private async insertAtSelection(text: string): Promise<boolean> {
        const host = this.host()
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

    /** Replace whole lines with a linewise register, keeping the first
     * line's block as the insertion point. */
    private async replaceLinewise(
        first: number,
        last: number,
        text: string,
    ): Promise<boolean> {
        if (last > first && !await this.deleteLines(first + 1, last, "insert"))
            return false
        const model = this.readModel()
        if (!model) return false
        if (model.caret.line !== first) {
            this.setCaret(this.linesCache, { line: first, column: 0 })
            if (!(await this.clearLine()).ok) return false
        } else if (!(await this.clearLine()).ok) {
            return false
        }
        const replacement = text.replace(/\n$/, "").split("\n")
        const empty = this.readModel()
        if (!empty) return false
        if (replacement[0] &&
            !await this.replaceRange(empty.caret, empty.caret, replacement[0]))
            return false
        for (let index = 1; index < replacement.length; index++) {
            if (!(await this.openLine("below")).ok) return false
            const at = this.readModel()
            if (!at) return false
            if (replacement[index] &&
                !await this.replaceRange(at.caret, at.caret, replacement[index]))
                return false
        }
        this.caretAtLine(first)
        return true
    }

    async replaceSelection(
        text: string,
        registerLinewise = false,
    ): Promise<EditResult> {
        const model = this.readModel()
        if (!model) return REJECTED
        const shape = model.selectionShape()
        if (shape === "none") return REJECTED
        const first = Math.min(model.anchor.line, model.head.line)
        const last = Math.max(model.anchor.line, model.head.line)
        const lines = this.linesCache
        if (shape === "line" || registerLinewise) {
            const firstLine = lines[first]
            const lastLine = lines[last]
            if (!firstLine || !lastLine) return REJECTED
            if (registerLinewise) {
                // A linewise register replaces the lines it touches. Keep
                // the first line's block so there is always a place for the
                // register text, even when the whole document was selected.
                if (!await this.replaceLinewise(first, last, text))
                    return REJECTED
                this.lineSelection = null
                return OK
            }
            // A charwise register over selected lines becomes the first
            // line's text; the first unit survives so insert mode has a
            // block to type in.
            const selected = lines.slice(first, last + 1)
            if (!selected.length || selected.some(line => !line.wholeBlock))
                return REJECTED
            const firstUnit = lineUnitFor(selected[0].block)
            const lastUnit = lineUnitFor(selected[selected.length - 1].block)
            const host = this.host()
            if (firstUnit === lastUnit) {
                selectUnitContent(host, firstUnit)
                const ok = await this.insertAtSelection(text)
                if (!ok) return REJECTED
                this.lineSelection = null
                return OK
            }
            const range = host.ownerDocument.createRange()
            const [startNode, startOffset] =
                blockBoundary(lastEditorBlock(firstUnit), true)
            const [endNode, endOffset] = unitContentEnd(lastUnit)
            if (!startNode || !endNode) return REJECTED
            range.setStart(startNode, startOffset)
            range.setEnd(endNode, endOffset)
            const selection = host.ownerDocument.getSelection()
            selection.removeAllRanges()
            selection.addRange(range)
            if (!await deleteRichSelection(host,
                () => host.ownerDocument.execCommand("delete"))) return REJECTED
            if (firstUnit.isConnected) selectUnitContent(host, firstUnit)
            const ok = await this.insertAtSelection(text)
            if (!ok) return REJECTED
            this.lineSelection = null
            return OK
        }
        const { first: from, last: to } = ordered(model.anchor, model.head)
        const start = model.offset(from)
        if (!await this.replaceRange(from, to, text)) return REJECTED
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
        const only = this.linesCache[first]
        if (first === last && only && !only.wholeBlock) {
            // A hard-break line inside a block goes with its own break, not
            // with the block around it.
            const host = this.host()
            const selection = host.ownerDocument.getSelection()
            if (!selection) return REJECTED
            const start = this.keyOnly
                ? lineTextStart(only)
                : lineContentStart(only)
            const end = this.keyOnly
                ? lineTextEnd(only)
                : lineWiseEnd(only)
            if (!start[0] || !end[0]) return REJECTED
            selection.setBaseAndExtent(start[0], start[1], end[0], end[1])
            const deleted = await deleteRichSelection(
                host,
                () => host.ownerDocument.execCommand(
                    "insertText", false, "",
                ),
                siteSettleMs(host),
            )
            if (!deleted) return REJECTED
            this.caretAtOffset(model.offset({ line: first, column: 0 }))
            return { ...OK, text: only.text + "\n" }
        }
        const removed = this.linesCache.slice(first, last + 1)
            .map(line => line.text + "\n")
            .join("")
        const host = this.host()
        const selectedBlocks = this.linesCache
            .slice(first, last + 1)
            .map(line => line.block)
        if (!await this.deleteLines(first, last)) return REJECTED
        // A model-owned editor can leave an emptied block where the line
        // was; drop selected blocks that survived empty.
        const blocks = editorBlocks(host)
        for (const block of selectedBlocks) {
            if (blocks.length <= 1) break
            if (!block.isConnected || !blocks.includes(block)) continue
            if (buildBlockText(block).text) continue
            block.remove()
            blocks.splice(blocks.indexOf(block), 1)
        }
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
                const start = this.keyOnly
                    ? lineTextStart(line)
                    : lineContentStart(line)
                const end = this.keyOnly
                    ? lineTextEnd(line)
                    : lineContentEnd(line)
                if (!start[0] || !end[0]) return REJECTED
                selection.setBaseAndExtent(start[0], start[1], end[0], end[1])
            }
            const site = siteReplaceText(host, "")
            let changed = false
            if (site !== null) changed = await site
            else {
                // The page-first delete cascade reaches model-owned editors
                // (Slate) that ignore a plain execCommand insert.
                changed = await deleteRichSelection(
                    host,
                    () => host.ownerDocument.execCommand(
                        "insertText", false, "",
                    ),
                    siteSettleMs(host),
                )
            }
            if (!changed) return REJECTED
            clearEmptyInlineMarks(line.block, selection)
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

    async indent(shift: 1 | -1, linewise: boolean): Promise<EditResult> {
        const model = this.readModel()
        if (!model) return REJECTED
        const host = this.host()
        const lines = this.linesCache
        const selected = linewise || model.selectionShape() !== "none"
        const first = selected
            ? Math.min(model.anchor.line, model.head.line)
            : model.caret.line
        const last = selected
            ? Math.max(model.anchor.line, model.head.line)
            : model.caret.line
        const targets: HTMLElement[] = []
        for (let index = first; index <= last; index++) {
            const line = lines[index]
            if (!line) continue
            const unit = lineUnitFor(line.block)
            if (!targets.includes(unit)) targets.push(unit)
        }
        if (!targets.length) return REJECTED
        // Indent bottom-up and outdent top-down so restructuring one line
        // does not move the ones still to do.
        const order = shift === 1 ? targets.slice().reverse() : targets
        const turn = () => new Promise<void>(resolve => setTimeout(resolve, 0))
        let changed = false
        for (const block of order) {
            if (!block.isConnected || !host.contains(block)) continue
            const selection = host.ownerDocument.getSelection()
            const [node, offset] = blockBoundary(block, false)
            if (!node || !host.contains(node)) continue
            selection.setBaseAndExtent(node, offset, node, offset)
            await turn()
            if (dispatchListIndentKey(host, shift === -1)) changed = true
            await turn()
        }
        const firstTarget = targets[0]
        if (firstTarget.isConnected && host.contains(firstTarget)) {
            const selection = host.ownerDocument.getSelection()
            const [node, offset] = blockBoundary(firstTarget, false)
            if (node && host.contains(node))
                selection.setBaseAndExtent(node, offset, node, offset)
        }
        this.lineSelection = null
        return changed ? OK : REJECTED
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
        const host = this.host()
        const site = siteHistory(host, operation)
        if (site !== null) return await site
        if (dispatchHistoryKey(host, operation)) return true
        return this.terminal(operation)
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
