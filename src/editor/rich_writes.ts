/** Rich write primitives: caret placement, range replacement, deletes and
 * the selection delete. Every write goes through the page-first cascade. */
import { EditResult, Point } from "./contract"
import {
    EditorLine,
    blockBoundary,
    blockCaret,
    blockCaretAt,
    buildBlockText,
    clearEmptyInlineMarks,
    editorBlocks,
    editorLines,
    firstEditorBlock,
    lastEditorBlock,
    lineContentEnd,
    lineContentStart,
    lineTextEnd,
    lineTextStart,
    lineUnitFor,
    lineWiseEnd,
    setBlockCaret,
    unitContentEnd,
} from "../vim/dom/model"
import { lineBounds } from "../vim/text"
import {
    deleteRichSelection,
    dispatchSyntheticInsert,
} from "../vim/dom/keys"
import {
    siteDeleteLine,
    siteInsertText,
    sitePolicy,
    siteReplaceText,
    siteSettleMs,
} from "../vim/sites/policies"
import { revealCaret } from "../vim/reveal"
import { lineStarts, ordered, pointAt } from "./textdoc"
import {
    openLineRich,
    selectUnitContent,
} from "./rich_dom"
import {
    RichState,
    domPoint,
    domPointBefore,
    readModel,
    selectedAtom,
} from "./rich_state"
import { OK, REJECTED } from "./rich_result"


export function setCaret(
    state: RichState,
    lines: EditorLine[],
    point: Point,
): void {
    const host = state.host
    const selection = host.ownerDocument.getSelection()
    const at = domPoint(state, lines, point)
    if (!selection || !at) return
    selection.setBaseAndExtent(at[0], at[1], at[0], at[1])
    state.lineSelection = null
    revealCaret(host)
}

/** Put the caret at a whole-document offset read from the current DOM. */
export function caretAtOffset(state: RichState, offset: number): void {
    const host = state.host
    const lines = editorLines(host)
    const texts = lines.map(line => line.text)
    const starts = lineStarts(texts)
    const length = texts.join("\n").length
    const at = pointAt(texts, starts, Math.max(0, Math.min(offset, length)))
    setCaret(state, lines, at)
}

export function caretAtLine(state: RichState, index: number): void {
    const host = state.host
    const lines = editorLines(host)
    if (!lines.length) return
    const at = Math.max(0, Math.min(index, lines.length - 1))
    setCaret(state, lines, { line: at, column: 0 })
}

/** Replace a projected char range through the page-first cascade. */
export async function replaceRange(
    state: RichState,
    from: Point,
    to: Point,
    text: string,
): Promise<boolean> {
    const host = state.host
    const start = domPoint(state, state.linesCache, from)
    const same = from.line === to.line && from.column === to.column
    const end = same
        ? domPoint(state, state.linesCache, to)
        : domPointBefore(state, state.linesCache, to)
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
export async function deleteLines(
    state: RichState,
    first: number,
    last: number,
    empty: "delete" | "insert" = "delete",
): Promise<boolean> {
    const host = state.host
    const lines = state.linesCache
    const firstLine = lines[first]
    const lastLine = lines[last]
    if (!firstLine || !lastLine) return false
    setCaret(state, lines, { line: first, column: 0 })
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

export async function deleteChars(
    state: RichState,
    count: number,
): Promise<EditResult> {
    const model = readModel(state)
    if (!model) return REJECTED
    const caret = model.offset(model.caret)
    const [, lineEnd] = lineBounds(model.text(), caret)
    const to = Math.min(lineEnd, caret + Math.max(1, count))
    if (to <= caret) return REJECTED
    const removed = model.text().slice(caret, to)
    if (!await replaceRange(state, model.point(caret), model.point(to), ""))
        return REJECTED
    caretAtOffset(state, caret)
    return { ...OK, text: removed }
}

export async function deleteToLineEnd(
    state: RichState,
): Promise<EditResult> {
    const model = readModel(state)
    if (!model) return REJECTED
    const caret = model.offset(model.caret)
    const [, lineEnd] = lineBounds(model.text(), caret)
    if (lineEnd <= caret) return REJECTED
    const removed = model.text().slice(caret, lineEnd)
    if (!await replaceRange(state, 
        model.point(caret),
        model.point(lineEnd),
        "",
    )) return REJECTED
    caretAtOffset(state, caret)
    return { ...OK, text: removed }
}

export async function replaceChar(
    state: RichState,
    char: string,
    count: number,
): Promise<EditResult> {
    const model = readModel(state)
    if (!model) return REJECTED
    const caret = model.offset(model.caret)
    const [, lineEnd] = lineBounds(model.text(), caret)
    const to = Math.min(lineEnd, caret + Math.max(1, count))
    if (to <= caret) return REJECTED
    const inserted = char.repeat(to - caret)
    if (state.keyOnly) {
        // Docs reads the real selection; give it the page's own replace
        // channel rather than editing the hidden mirror value.
        const host = state.host
        const start = domPoint(state, state.linesCache, model.point(caret))
        const end = domPoint(state, state.linesCache, model.point(to))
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
    if (!await replaceRange(state, 
        model.point(caret),
        model.point(to),
        inserted,
    )) return REJECTED
    caretAtOffset(state, caret + inserted.length)
    return OK
}

export async function deleteSelection(
    state: RichState,
    linewise: boolean,
    keepCaret = false,
): Promise<EditResult> {
    const model = readModel(state)
    if (!model) return REJECTED
    const shape = model.selectionShape()
    if (shape === "none") return REJECTED
    const removed = model.selectionText() ?? ""
    if (linewise || shape === "line") {
        const first = Math.min(model.anchor.line, model.head.line)
        const last = Math.max(model.anchor.line, model.head.line)
        const host = state.host
        if (state.multiRoot && sitePolicy(host)?.deleteLine) {
            // Multi-root block editors (Notion) render each logical line in a
            // separate contenteditable leaf. A live DOM range across those
            // leaves can delete only the first leaf; use the page's own line
            // delete hook once per selected line instead. Resolve the host
            // after placing the caret inside a leaf: the rendered linewise
            // range can be anchored on an ancestor outside the leaf.
            let leafHost: HTMLElement | null = null
            for (let index = first; index <= last; index++) {
                const lines = leafHost
                    ? editorLines(leafHost)
                    : state.linesCache
                if (!lines.length) return REJECTED
                setCaret(state, lines, {
                    line: Math.min(first, lines.length - 1),
                    column: 0,
                })
                leafHost = state.host
                const site = siteDeleteLine(leafHost)
                if (site === null || !await site) return REJECTED
                await new Promise<void>(resolve => setTimeout(resolve, 0))
            }
            state.lineSelection = null
            const remaining = leafHost ? editorLines(leafHost) : []
            if (remaining.length)
                caretAtLine(state, Math.min(first, remaining.length - 1))
            return { ...OK, text: removed }
        }
        const selectedBlocks = state.linesCache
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
            : await deleteLines(state, first, last, "insert")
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
        state.lineSelection = null
        caretAtLine(state, first)
        return { ...OK, text: removed }
    }
    const { first, last } = ordered(model.anchor, model.head)
    const start = model.offset(first)
    // Delete the live DOM range: it keeps element-level selections (a
    // code span, a whole block) and inline marks exactly as the old
    // visual lane did.
    const host = state.host
    const selection = host.ownerDocument.getSelection()
    const range = selection?.rangeCount ? selection.getRangeAt(0) : null
    if (!range || range.collapsed ||
        !host.contains(range.startContainer) ||
        !host.contains(range.endContainer)) {
        if (!await replaceRange(state, first, last, "")) return REJECTED
        caretAtOffset(state, start)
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
        caretAtOffset(state, start)
    }
    return { ...OK, text: removed }
}

/** Insert at the live selection through the page-first channel. */
