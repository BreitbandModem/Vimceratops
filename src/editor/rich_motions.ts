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
    setSiteCaret,
    siteMotionTarget,
} from "../vim/sites/policies"
import { semanticKeyForMotion } from "../vim/sites/keys"
import { dispatchSiteBoundaryKey } from "../vim/sites/policies"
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
    const before = caretRect(state)
    selection.modify("move", direction, "line")
    if (!selection.anchorNode || !host.contains(selection.anchorNode)) {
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
            if (!setSiteCaret(host, sitePoint)) return null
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
            if (lineMove(state, direction, extend)) moved = true
            else if (dispatchSiteBoundaryKey(state.host, direction)) moved = true
            else break
        }
        // Layout-free realms (jsdom) and editors whose selection.modify
        // is unavailable: fall back to the shared line model.
        return moved || selection(state, model => model.move(motion, count, extend))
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

