/** Rich line-level operations: visual put, whole-line replacement, open
 * lines, put and list indent. */
import { EditResult } from "./contract"
import {
    blockBoundary,
    buildBlockText,
    clearEmptyInlineMarks,
    editorBlocks,
    editorLines,
    lastEditorBlock,
    lineContentEnd,
    lineContentStart,
    lineTextEnd,
    lineTextStart,
    lineUnitFor,
    lineWiseEnd,
    unitContentEnd,
} from "../vim/dom/model"
import {
    deleteRichSelection,
    dispatchListIndentKey,
    dispatchSyntheticInsert,
} from "../vim/dom/keys"
import {
    siteInsertText,
    siteReplaceText,
    siteSettleMs,
} from "../vim/sites/policies"
import { ordered } from "./textdoc"
import {
    openLineRich,
    selectUnitContent,
} from "./rich_dom"
import { RichState, readModel } from "./rich_state"
import { OK, REJECTED } from "./rich_result"
import {
    caretAtLine,
    caretAtOffset,
    deleteLines,
    replaceRange,
    setCaret,
} from "./rich_writes"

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
        // A page that leaves an emptied block behind still means the line
        // is gone; keep the first unit as the insertion point.
        const blocks = editorBlocks(host)
        for (const line of selected.slice(1)) {
            const block = line.block
            if (blocks.length <= 1) break
            if (!block.isConnected || !blocks.includes(block)) continue
            if (buildBlockText(block).text) continue
            block.remove()
            blocks.splice(blocks.indexOf(block), 1)
        }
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

