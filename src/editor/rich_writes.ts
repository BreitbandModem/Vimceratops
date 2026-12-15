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
    dispatchSyntheticKey,
    dispatchSyntheticInsert,
    waitForEditorChange,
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

/** Remove one empty block through the page's own Backspace handling when
 * possible, so model-owned editors keep their document in sync. Direct DOM
 * removal is the fallback for pages that ignore synthetic keys. */
async function removeEmptyBlock(
    host: HTMLElement,
    blocks: HTMLElement[],
    index: number,
): Promise<void> {
    const block = blocks[index]
    if (!block?.isConnected || !host.contains(block)) return
    const selection = host.ownerDocument.getSelection()
    if (!selection) return
    const before = host.innerHTML
    // Backspace at the start of the next block merges it into an empty first
    // block; otherwise Backspace at the empty block's own start joins it
    // into the previous block.
    const target = index === 0 ? blocks[index + 1] : block
    if (!target || !host.contains(target)) {
        block.remove()
        return
    }
    const [node, offset] = blockBoundary(target, false)
    if (!node || !host.contains(node)) return
    selection.setBaseAndExtent(node, offset, node, offset)
    const consumed = dispatchSyntheticKey(host, "Backspace")
    if (consumed && host.innerHTML === before) {
        await waitForEditorChange(
            host,
            before,
            Math.max(250, siteSettleMs(host)),
        )
    }
    if (host.innerHTML !== before) return
    // A page that ignores or replaces the model edit still needs the DOM
    // cleanup, as long as the block is still an emptied node. Re-resolve
    // by position because a re-render may have replaced the element.
    const current = editorBlocks(host)
    const candidate = current[index] ?? block
    if (current.length > 1 && candidate.isConnected &&
        host.contains(candidate) && !buildBlockText(candidate).text)
        candidate.remove()
}

/** Remove blocks emptied by a linewise delete. The page's transaction may
 * replace the paragraph elements (Jira recreates local-id nodes), so the
 * original block references are not enough: remove the expected number of
 * extra empty blocks around the deletion position as well. */
export async function removeEmptiedBlocks(
    host: HTMLElement,
    first: number,
    expectedBlocks: number,
): Promise<void> {
    const floor = Math.max(1, expectedBlocks)
    while (true) {
        const blocks = editorBlocks(host)
        if (blocks.length <= floor || blocks.length <= 1) break
        const start = Math.max(0, Math.min(first, blocks.length - 1))
        let target = -1
        for (let scan = start; scan < blocks.length; scan++) {
            if (!buildBlockText(blocks[scan]).text) {
                target = scan
                break
            }
        }
        if (target < 0) {
            for (let scan = start - 1; scan >= 0; scan--) {
                if (!buildBlockText(blocks[scan]).text) {
                    target = scan
                    break
                }
            }
        }
        if (target < 0) break
        await removeEmptyBlock(host, blocks, target)
        // Stop if the page left the same number of blocks in place; there is
        // no progress to make even if an empty block still matches.
        if (editorBlocks(host).length >= blocks.length) break
    }
}

/** Count the blocks a linewise deletion should leave behind, based on the
 * whole blocks covered by the selected lines before the page handles it. */
export function linewiseExpectedBlocks(
    host: HTMLElement,
    lines: EditorLine[],
): number {
    const original = editorBlocks(host)
    const whole = new Set<HTMLElement>()
    for (const line of lines) {
        if (line.wholeBlock) whole.add(line.block)
    }
    const removed = original.filter(block => whole.has(block)).length
    return Math.max(1, original.length - removed)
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
        const selectedLines = state.linesCache.slice(first, last + 1)
        const expectedBlocks = linewiseExpectedBlocks(host, selectedLines)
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
        // drop the extra empty block(s) and keep one.
        await removeEmptiedBlocks(host, first, expectedBlocks)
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
