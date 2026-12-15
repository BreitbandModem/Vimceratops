/** Rich-adapter motions, text objects and selection operations. */
import { Motion, TextObject } from "./contract"
import {
    LineSelectionState,
    RichState,
    selection,
} from "./rich_state"
import {
    BlockPoint,
    blockCaret,
    blockMotionTarget,
    blockPointToDom,
    blockPointToDomBefore,
    blockWordStartTarget,
    editorBlocks,
    setBlockCaret,
} from "../vim/dom/model"
import {
    changeWordTarget,
    lineBounds,
    vimFindTarget,
    wordTextBounds,
} from "../vim/text"
import {
    visual_around_paragraph,
    visual_inside_paragraph,
    visualBackticksAfterCaret,
    visualBackticksOnCaret,
} from "./rich_objects"
import {
    dispatchPreferredSiteKey,
    dispatchSiteBoundaryKey,
    setSiteCaret,
    siteLineNeighbor,
    siteMotionTarget,
} from "../vim/sites/policies"
import { semanticKeyForMotion } from "../vim/sites/keys"
import { revealCaret } from "../vim/reveal"

/** The caret's viewport rect, or null without layout. Used to tell a real
 * visual-line move from selection.modify clamping at a line edge. */
export function caretRect(state: RichState): DOMRect | null {
    const host = state.host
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

function selectionBlock(state: RichState): HTMLElement | null {
    const host = state.host
    const selection = host.ownerDocument.getSelection()
    const node = selection?.focusNode || selection?.anchorNode
    if (!node) return null
    const element = node.nodeType === Node.ELEMENT_NODE
        ? node as HTMLElement
        : node.parentElement
    if (!element) return null
    const blocks = editorBlocks(host)
    return blocks.find(block => block === element || block.contains(element)) ||
        blocks.find(block => element.contains(block)) || null
}

/** Apply a site-policy motion target, extending the current selection when
 * requested (operators and visual mode). */
function applySitePoint(
    state: RichState,
    host: HTMLElement,
    point: BlockPoint,
    extend: boolean,
): boolean {
    if (!extend) return setSiteCaret(host, point)
    const selection = host.ownerDocument.getSelection()
    if (!selection?.anchorNode) return false
    const anchorNode = selection.anchorNode
    const anchorOffset = selection.anchorOffset
    const [node, offset] = blockPointToDom(point.block, point.offset)
    if (!node || !host.contains(node)) return false
    const leaf = point.block.closest<HTMLElement>('[contenteditable="true"]') ||
        point.block
    try {
        if (leaf !== host && typeof leaf.focus === "function")
            leaf.focus({ preventScroll: true })
    } catch (_) {
        // The selection below still targets the point.
    }
    selection.setBaseAndExtent(anchorNode, anchorOffset, node, offset)
    return true
}

/** Move by rendered lines inside the block, as the browser's own j/k do;
 * the site boundary key crosses blocks when the browser cannot. */
export function lineMove(
    state: RichState,
    direction: "forward" | "backward",
    extend: boolean,
): boolean {
    const host = state.host
    const selection = host.ownerDocument.getSelection()
    if (!selection?.anchorNode || !host.contains(selection.anchorNode))
        return false
    if (extend) {
        const anchorNode = selection.anchorNode
        const anchorOffset = selection.anchorOffset
        const focus = selection.focusNode
        const focusOffset = selection.focusOffset
        const beforeBlock = selectionBlock(state)
        selection.modify("extend", direction, "line")
        if (!selection.focusNode || !host.contains(selection.focusNode)) {
            if (focus) selection.setBaseAndExtent(anchorNode, anchorOffset, focus, focusOffset)
            return false
        }
        const afterBlock = selectionBlock(state)
        const unchanged = selection.focusNode === focus &&
            selection.focusOffset === focusOffset
        if (unchanged ||
            (beforeBlock && afterBlock && beforeBlock !== afterBlock)) {
            // Browser line motion across separate block leaves lands at a
            // leaf edge instead of preserving the column; layout-free realms
            // do not move at all. Revert and let the caller use the shared
            // line model for this cross-block move.
            if (focus) selection.setBaseAndExtent(anchorNode, anchorOffset, focus, focusOffset)
            return false
        }
        revealCaret(host)
        return true
    }
    const node = selection.anchorNode
    const offset = selection.anchorOffset
    const focus = selection.focusNode
    const focusOffset = selection.focusOffset
    const beforeBlock = selectionBlock(state)
    const before = caretRect(state)
    selection.modify("move", direction, "line")
    if (!selection.anchorNode || !host.contains(selection.anchorNode)) {
        selection.setBaseAndExtent(node, offset, node, offset)
        return false
    }
    const afterBlock = selectionBlock(state)
    if (beforeBlock && afterBlock && beforeBlock !== afterBlock) {
        // Browser line motion across separate editable leaves can land at
        // the next leaf's edge. Restore the original caret so a site
        // boundary key or the shared line model can preserve the column.
        selection.setBaseAndExtent(node, offset, node, offset)
        return false
    }
    const unchanged =
        selection.anchorNode === node && selection.anchorOffset === offset &&
        selection.focusNode === focus && selection.focusOffset === focusOffset
    const after = caretRect(state)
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
        const stepped = caretRect(state)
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

function selectionSnapshot(state: RichState) {
    const selection = state.host.ownerDocument.getSelection()
    return {
        anchorNode: selection?.anchorNode ?? null,
        anchorOffset: selection?.anchorOffset ?? 0,
        focusNode: selection?.focusNode ?? null,
        focusOffset: selection?.focusOffset ?? 0,
    }
}

function selectionChanged(
    before: ReturnType<typeof selectionSnapshot>,
    state: RichState,
): boolean {
    const selection = state.host.ownerDocument.getSelection()
    return !!selection && (
        selection.anchorNode !== before.anchorNode ||
        selection.anchorOffset !== before.anchorOffset ||
        selection.focusNode !== before.focusNode ||
        selection.focusOffset !== before.focusOffset
    )
}

/** The block-local hot path: one O(block) caret read and one selection
 * write, with no whole-document line table. Returns null when the motion
 * needs the document projection (line moves, line selections, counts). */
export function blockMove(
    state: RichState,
    motion: Motion,
    count: number,
    extend: boolean,
): boolean | null {
    if (count !== 1 || state.lineSelection) return null
    const host = state.host
    const model = blockCaret(host)
    if (!model) return null

    if (typeof motion !== "object") {
        const semantic = semanticKeyForMotion(motion)
        if (semantic && dispatchPreferredSiteKey(host, semantic)) return true
        const sitePoint = siteMotionTarget(host, model, motion)
        if (sitePoint) {
            if (!applySitePoint(state, host, sitePoint, extend)) return null
            state.lineSelection = null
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
    state.lineSelection = null
    revealCaret(host)
    return true
}

/** The block-local word-object path, shared by iw/aw/cw. */
export function blockSelectWord(
    state: RichState,
    object: TextObject,
    around: boolean,
    change: boolean,
): boolean | null {
    const host = state.host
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
    state.lineSelection = null
    revealCaret(host)
    return true
}

export function move(
    state: RichState,
    motion: Motion,
    count: number,
    extend: boolean,
): boolean {
    // A line selection lives in the shared model; the browser's
    // selection.modify cannot move its focus line.
    if (state.lineSelection)
        return selection(state, model => model.move(motion, count, extend))
    // An operator's find range is inclusive/exclusive, which the
    // block-local move does not model.
    if (typeof motion === "object" && motion.operator)
        return selection(state, model => model.move(motion, count, extend))
    if (motion === "next_line" || motion === "previous_line") {
        const direction = motion === "next_line" ? "forward" : "backward"
        let moved = false
        for (let index = 0; index < Math.max(1, count); index++) {
            const host = state.host
            const neighborModel = blockCaret(host)
            const neighbor = neighborModel
                ? siteLineNeighbor(host, neighborModel, motion === "next_line"
                    ? "next_line"
                    : "previous_line")
                : null
            if (neighbor) {
                if (!applySitePoint(state, host, neighbor, extend)) break
                state.lineSelection = null
                revealCaret(host)
                moved = true
                continue
            }
            if (lineMove(state, direction, extend)) {
                moved = true
                continue
            }
            // Browser line motion across separate editable leaves is not
            // reliable, and a synthetic page boundary key can update the
            // caret asynchronously after we return. Use the shared line
            // model directly for the cross-block step.
            if (!extend && !state.multiRoot) {
                const before = selectionSnapshot(state)
                if (dispatchSiteBoundaryKey(state.host, direction) &&
                    selectionChanged(before, state)) {
                    moved = true
                    continue
                }
            }
            // A page that ignores synthetic boundary keys, a cross-block
            // visual extension, or a layout-free realm: use the shared line
            // model for this step.
            if (selection(state, model => model.move(motion, 1, extend))) {
                moved = true
                continue
            }
            break
        }
        return moved
    }
    const fast = blockMove(state, motion, count, extend)
    if (fast !== null) return fast
    return selection(state, model => model.move(motion, count, extend))
}

export function selectObject(
    state: RichState,
    object: TextObject,
    around: boolean,
    change?: boolean,
): boolean {
    const host = state.host
    if (object === "paragraph") {
        // Paragraphs are structural: block boundaries and blank lines
        // both delimit them. Reuse the proven rich selection recipe.
        const selected = change
            ? around
                ? visual_inside_paragraph(host, false, state.keyOnly)
                : visual_inside_paragraph(host, true, state.keyOnly)
            : around
                ? visual_around_paragraph(host, false, state.keyOnly)
                : visual_inside_paragraph(host, false, state.keyOnly)
        if (selected) state.lineSelection = null
        return selected
    }
    if (object === "code_span") {
        // Jira renders `text` as <code> or span.code: the element itself
        // is the span. A literal pair on the line wins over a code span
        // further along, as in the old visual lane.
        if (visualBackticksOnCaret(host, around)) {
            state.lineSelection = null
            return true
        }
        if (selection(state, 
            model => model.selectObject("backticks", around)))
            return true
        if (visualBackticksAfterCaret(host, around)) {
            state.lineSelection = null
            return true
        }
        return false
    }
    if (object === "word" || object === "big_word") {
        const fast = blockSelectWord(state, object, around, !!change)
        if (fast !== null) return fast
    }
    return selection(state, model => model.selectObject(object, around, change))
}

export function selectLines(
    state: RichState,
    count: number,
    extend: boolean,
): boolean {
    return selection(state, model => model.selectLines(count, extend))
}

export function convertSelection(
    state: RichState,
    kind: "char" | "line",
): boolean {
    return selection(state, model => model.convertSelection(kind))
}

export function swapSelectionEnds(state: RichState): boolean {
    return selection(state, model => model.swapSelectionEnds())
}

export function collapseSelection(
    state: RichState,
    to: "start" | "end" | "focus",
): boolean {
    return selection(state, model => model.collapseSelection(to))
}

export function saveSelection(state: RichState): unknown {
    const host = state.host
    const selection = host.ownerDocument.getSelection()
    const range = selection?.rangeCount
        ? selection.getRangeAt(0).cloneRange()
        : null
    return {
        range,
        lineSelection: state.lineSelection ? { ...state.lineSelection } : null,
    }
}

export function restoreSelection(
    state: RichState,
    snapshot: unknown,
): boolean {
    if (!snapshot || typeof snapshot !== "object") return false
    const saved = snapshot as {
        range: Range | null
        lineSelection: LineSelectionState | null
    }
    state.lineSelection = saved.lineSelection
    const host = state.host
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

