/** Rich-adapter edits: text replacement, line deletes, visual put, open
 * lines and list indent. Every write goes through the page-first cascade. */
import { EditResult, Point } from "./contract"
import {
    EditorLine,
    blockBoundary,
    blockCaret,
    blockCaretAt,
    blockIsEmpty,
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
    dispatchListIndentKey,
    dispatchSyntheticInsert,
} from "../vim/dom/keys"
import {
    siteDeleteLine,
    siteInsertText,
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

const UNSUPPORTED: EditResult = { ok: false, reason: "unsupported" }
const REJECTED: EditResult = { ok: false, reason: "rejected" }
const OK = { ok: true } as const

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
export async function insertAtSelection(
    state: RichState,
    text: string,
): Promise<boolean> {
    const host = state.host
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
export async function replaceLinewise(
    state: RichState,
    first: number,
    last: number,
    text: string,
): Promise<boolean> {
    if (last > first && !await deleteLines(state, first + 1, last, "insert"))
        return false
    const model = readModel(state)
    if (!model) return false
    if (model.caret.line !== first) {
        setCaret(state, state.linesCache, { line: first, column: 0 })
        if (!(await clearLine(state)).ok) return false
    } else if (!(await clearLine(state)).ok) {
        return false
    }
    const replacement = text.replace(/\n$/, "").split("\n")
    const empty = readModel(state)
    if (!empty) return false
    if (replacement[0] &&
        !await replaceRange(state, empty.caret, empty.caret, replacement[0]))
        return false
    for (let index = 1; index < replacement.length; index++) {
        if (!(await openLine(state, "below")).ok) return false
        const at = readModel(state)
        if (!at) return false
        if (replacement[index] &&
            !await replaceRange(state, at.caret, at.caret, replacement[index]))
            return false
    }
    caretAtLine(state, first)
    return true
}

export async function replaceSelection(
    state: RichState,
    text: string,
    registerLinewise = false,
): Promise<EditResult> {
    const model = readModel(state)
    if (!model) return REJECTED
    const shape = model.selectionShape()
    if (shape === "none") return REJECTED
    const first = Math.min(model.anchor.line, model.head.line)
    const last = Math.max(model.anchor.line, model.head.line)
    const lines = state.linesCache
    if (shape === "line" || registerLinewise) {
        const firstLine = lines[first]
        const lastLine = lines[last]
        if (!firstLine || !lastLine) return REJECTED
        if (registerLinewise) {
            // A linewise register replaces the lines it touches. Keep
            // the first line's block so there is always a place for the
            // register text, even when the whole document was selected.
            if (!await replaceLinewise(state, first, last, text))
                return REJECTED
            state.lineSelection = null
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
        const host = state.host
        if (firstUnit === lastUnit) {
            selectUnitContent(host, firstUnit)
            const ok = await insertAtSelection(state, text)
            if (!ok) return REJECTED
            state.lineSelection = null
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
        const ok = await insertAtSelection(state, text)
        if (!ok) return REJECTED
        state.lineSelection = null
        return OK
    }
    const { first: from, last: to } = ordered(model.anchor, model.head)
    const start = model.offset(from)
    if (!await replaceRange(state, from, to, text)) return REJECTED
    caretAtOffset(state, start + text.length)
    return OK
}

export async function deleteLine(
    state: RichState,
    count: number,
): Promise<EditResult> {
    const model = readModel(state)
    if (!model) return REJECTED
    const first = model.caret.line
    const last = Math.min(
        state.linesCache.length - 1,
        first + Math.max(1, count) - 1,
    )
    const only = state.linesCache[first]
    if (first === last && only && !only.wholeBlock) {
        // A hard-break line inside a block goes with its own break, not
        // with the block around it.
        const host = state.host
        const selection = host.ownerDocument.getSelection()
        if (!selection) return REJECTED
        const start = state.keyOnly
            ? lineTextStart(only)
            : lineContentStart(only)
        const end = state.keyOnly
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
        caretAtOffset(state, model.offset({ line: first, column: 0 }))
        return { ...OK, text: only.text + "\n" }
    }
    const removed = state.linesCache.slice(first, last + 1)
        .map(line => line.text + "\n")
        .join("")
    const host = state.host
    const selectedBlocks = state.linesCache
        .slice(first, last + 1)
        .map(line => line.block)
    if (!await deleteLines(state, first, last)) return REJECTED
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
    caretAtLine(state, first)
    return { ...OK, text: removed }
}

export async function clearLine(
    state: RichState,
): Promise<EditResult> {
    const model = readModel(state)
    if (!model) return REJECTED
    const line = state.linesCache[model.caret.line]
    if (!line) return REJECTED
    const host = state.host
    const selection = host.ownerDocument.getSelection()
    if (!selection) return REJECTED
    if (line.text) {
        if (line.wholeBlock &&
            line.block.querySelector('[contenteditable="false"]')) {
            selection.selectAllChildren(line.block)
        } else {
            const start = state.keyOnly
                ? lineTextStart(line)
                : lineContentStart(line)
            const end = state.keyOnly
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
    caretAtLine(state, model.caret.line)
    return { ...OK, text: line.text + "\n" }
}

export async function openLine(
    state: RichState,
    where: "above" | "below",
): Promise<EditResult> {
    const model = readModel(state)
    if (!model) return REJECTED
    const opened = await openLineRich(state.host, where === "above")
    return opened ? OK : REJECTED
}

/** Insert whole lines at `index` through the page's open-line channel. */
export async function insertLines(
    state: RichState,
    index: number,
    replacement: string[],
): Promise<boolean> {
    if (!replacement.length) return true
    const host = state.host
    const current = editorLines(host)
    const target = Math.max(0, Math.min(index, current.length))
    if (target < current.length) {
        setCaret(state, current, { line: target, column: 0 })
        if (!(await openLine(state, "above")).ok) return false
    } else {
        const last = current.length - 1
        setCaret(state, current, {
            line: last,
            column: current[last].text.length,
        })
        if (!(await openLine(state, "below")).ok) return false
    }
    for (let line = 0; line < replacement.length; line++) {
        if (replacement[line]) {
            const model = readModel(state)
            if (!model) return false
            if (!await replaceRange(state, 
                model.caret,
                model.caret,
                replacement[line],
            )) return false
        }
        if (line < replacement.length - 1) {
            if (!(await openLine(state, "below")).ok) return false
        }
    }
    caretAtLine(state, target)
    return true
}

export async function put(
    state: RichState,
    text: string,
    linewise: boolean,
    after: boolean,
): Promise<EditResult> {
    const model = readModel(state)
    if (!model) return REJECTED
    if (!linewise) {
        const caret = model.offset(model.caret)
        if (!await replaceRange(state, model.caret, model.caret, text))
            return REJECTED
        caretAtOffset(state, caret + text.length)
        return OK
    }
    const replacement = text.replace(/\n$/, "").split("\n")
    const index = model.caret.line + (after ? 1 : 0)
    if (!await insertLines(state, index, replacement)) return REJECTED
    caretAtLine(state, index)
    return OK
}

export async function indent(
    state: RichState,
    shift: 1 | -1,
    linewise: boolean,
): Promise<EditResult> {
    const model = readModel(state)
    if (!model) return REJECTED
    const host = state.host
    const lines = state.linesCache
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
    state.lineSelection = null
    return changed ? OK : REJECTED
}

