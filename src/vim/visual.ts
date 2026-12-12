/** Visual-mode helpers for the Vim editor layer: motions, text objects,
 * line selections and the visual delete/yank/change/put commands.
 * Re-exported by `editor.ts`, which keeps the `text.*` command surface
 * unchanged. */

import { applyToElem, isTextInput, isHTMLElement } from "../editor_utils"
import type { Register } from "../state"
import { Snapshot } from "./surface/contract"
import { surfaceFor } from "./surface/resolver"
import { inputCaret, inputSelectionEnds } from "./caret"
import {
    TextPair,
    bracketPair,
    lineBounds,
    lineStarts,
    motionTarget,
    paragraphBounds,
    parenPair,
    quotePair,
    vimBigWordTarget,
    vimMotions,
    vimWordTarget,
    visualLinePosition,
    wordTextBounds,
} from "./text"
import {
    blockBoundary,
    blockCaret,
    blockCaretAt,
    blockMotionTarget,
    blockPointToDom,
    blockWordStartTarget,
    blockLines,
    buildBlockText,
    caretBlock,
    caretEditor,
    clearEmptyInlineMarks,
    deleteRichSelection,
    deletionOutcome,
    dispatchSyntheticKey,
    editorBlocks,
    editorLineAtCaret,
    editorLines,
    editorParagraphs,
    lastEditorBlock,
    lineContentEnd,
    lineContentStart,
    lineIndexAt,
    lineIndexAtDomPoint,
    lineTextEnd,
    lineTextStart,
    lineUnitFor,
    lineWiseEnd,
    lineWiseStart,
    paragraphAt,
    setBlockCaret,
    unitContentEnd,
    BlockPoint,
    EditorLine,
} from "./dom"
import {
    putOverUnits,
    selectUnitContent,
} from "./put"
import { siteKeyOnly, siteLineBlocks } from "./sites"
import { revealCaret } from "./reveal"

/** A selection over a snapshot's text, anchor first and direction kept. */
export interface VisualSelection {
    anchor: number
    head: number
}

/** Extend a flat selection to `target`: the anchor stays, the focus moves. */
export function extendSelection(
    snap: Snapshot,
    target: number,
): VisualSelection {
    return { anchor: snap.selection.anchor, head: target }
}

/** Swap the active and fixed ends of a snapshot selection, keeping the
 * direction: the old caret becomes the anchor and vice versa. Both
 * substrates land this through `setSelection`; the flat driver round-trips
 * the offsets without a scan, the DOM driver through the same `editorText`
 * pass the pre-surface node swap implicitly avoided. Visual `o` is a rare
 * command, so that price is the honest one for a direction-preserving write
 * the contract can actually see. */
export function swappedSelection(snap: Snapshot): VisualSelection {
    const { anchor, head } = snap.selection
    return { anchor: head, head: anchor }
}

/** The range a quote/paren/bracket text object selects over a snapshot: the
 * found pair, narrowed to its contents or widened to its delimiters.
 * Shared by both substrates - the DOM surface's `text()` is the same
 * `editorText` concatenation the rich lane read directly. */
export function textObjectSelection(
    snap: Snapshot,
    find: (text: string, caret: number) => TextPair | null,
    around: boolean,
): VisualSelection | null {
    const pair = find(snap.text(), snap.selection.head)
    if (!pair) return null
    return around
        ? { anchor: pair[0], head: pair[1] + 1 }
        : { anchor: pair[0] + 1, head: pair[1] }
}

/** The flat visual motion target over a snapshot, or null when the motion
 * has no answer. Line moves keep the caret's column. */
export function visualMoveTarget(
    snap: Snapshot,
    direction: "forward" | "backward",
    unit: "character" | "line",
): number {
    const focus = snap.selection.head
    if (unit === "line")
        return visualLinePosition(snap.text(), focus, direction)
    return Math.max(0, Math.min(
        snap.text().length,
        focus + (direction === "forward" ? 1 : -1),
    ))
}

/** The flat bounds of a linewise selection: the first selected line's start
 * to the line after the last. With `includeNewline` false the last line's
 * newline stays out, as a characterwise conversion requires. */
export function lineSelectionSpan(
    snap: Snapshot,
    state: { anchor: number; focus: number; reversed?: boolean },
    includeNewline = true,
): { from: number; to: number; backward: boolean } | null {
    const text = snap.text()
    const starts = lineStarts(text)
    const bounds = lineSelectionBounds(state, starts.length)
    const start = starts[bounds.first]
    if (start === undefined) return null
    const next = starts[bounds.last + 1]
    const end = includeNewline || next === undefined
        ? (next ?? text.length)
        : next - 1
    const backward = state.focus < state.anchor ||
        (state.focus === state.anchor && !!state.reversed)
    return { from: start, to: end, backward }
}

/** The start of the focus line in a flat linewise selection. */
export function lineSelectionFocusStart(
    snap: Snapshot,
    state: { anchor: number; focus: number },
): number | null {
    const starts = lineStarts(snap.text())
    const bounds = lineSelectionBounds(state, starts.length)
    return starts[bounds.focus] ?? null
}

/** The range a visual `p`/`P` replaces over a snapshot: the character
 * selection itself, or the whole lines it touches for a linewise register.
 * `text` is the replacement that goes in. */
export function visualPutRange(
    snap: Snapshot,
    text: string,
    linewise: boolean,
): { from: number; to: number; text: string } | null {
    const value = snap.text()
    const start = Math.min(snap.selection.anchor, snap.selection.head)
    const end = Math.max(snap.selection.anchor, snap.selection.head)
    if (start === end) return null
    if (!linewise) return { from: start, to: end, text }
    const lineStart = value.lastIndexOf("\n", start - 1) + 1
    const last = Math.max(start, end - 1)
    const newline = value.indexOf("\n", last)
    return {
        from: lineStart,
        to: newline < 0 ? value.length : newline,
        text: text.replace(/\n$/, ""),
    }
}

/** Extend a key-only mirror input's selection by one arrow per character.
 * Ace owns the real selection behind its textarea; Shift+Arrow moves it,
 * while setting the textarea selection directly does not. Off the mirrored
 * line, return false so the caller can keep its fallback. */
function moveMirrorSelectionTo(
    e: HTMLElement,
    input: HTMLInputElement | HTMLTextAreaElement,
    target: number,
): boolean {
    const { focus } = inputSelectionEnds(input)
    if (target === focus) return false
    const [lineStart, lineEnd] = lineBounds(input.value, focus)
    if (target < lineStart || target > lineEnd) return false
    const key = target > focus ? "ArrowRight" : "ArrowLeft"
    for (let steps = Math.abs(target - focus); steps > 0; steps--)
        dispatchSyntheticKey(e, { key, shiftKey: true })
    return true
}

/** Extend the active visual selection to a Vim motion target. */
export function visual_motion(e: HTMLElement, motion?: string): boolean {
    if (!e || !motion || !vimMotions.has(motion)) return false
    if (e.isContentEditable) {
        // Recorded deferral (EDITING_SURFACE_TARGET §5.1): the block-local
        // motion family stays on its native BlockPoint channel. Its target
        // is computed over the caret's block (`blockMotionTarget`), and
        // routing the range through `setSelection` would price every press
        // at a whole-editor `editorText` pass - the C2 regression. The
        // surface contract's block-scoped write is a caret, not a range.
        const selection = e.ownerDocument.getSelection()
        if (!selection?.anchorNode || !selection.focusNode ||
            !e.contains(selection.anchorNode) || !e.contains(selection.focusNode)) return false
        const { anchorNode, anchorOffset } = selection
        const model = blockCaret(e)
        if (!model) return false
        const point = blockMotionTarget(e, model, motion)
        if (point === null ||
            (point.block === model.block && point.offset === model.textOffset))
            return false
        const [focusNode, focusOffset] = blockPointToDom(point.block, point.offset)
        if (!focusNode || !e.contains(focusNode)) return false
        // The anchor endpoint stays where it is; only the focus moves.
        selection.setBaseAndExtent(anchorNode, anchorOffset, focusNode, focusOffset)
        revealCaret(e)
        return true
    }
    const surface = surfaceFor(e)
    if (siteKeyOnly(e) && !surface) {
        return applyToElem(e, input => {
            if (!isTextInput(input)) return false
            if (input.selectionStart === null || input.selectionEnd === null) return false
            const { anchor, focus } = inputSelectionEnds(input)
            const target = motionTarget(input.value, focus, motion)
            if (target === null || target === focus) return false
            return moveMirrorSelectionTo(e, input, target)
        })
    }
    if (!surface) return false
    const snap = surface.snapshot()
    const target = motionTarget(snap.text(), snap.selection.head, motion)
    if (target === null || target === snap.selection.head) return false
    const { anchor, head } = extendSelection(snap, target)
    return surface.setSelection(anchor, head)
}

function visualMove(e: HTMLElement, direction: "forward" | "backward", unit: "character" | "line"): boolean {
    if (!e) return false
    if (e.isContentEditable) {
        // Recorded deferral (§5.1): the browser's own `selection.modify` is
        // the visual-line channel (`l`/`h`/`j`/`k` over wrapped rendering and
        // pills). A snapshot's logical lines cannot reproduce it, and the
        // block-model fallback is already the native BlockPoint lane.
        const selection = e.ownerDocument.getSelection()
        if (!selection?.anchorNode || !e.contains(selection.anchorNode)) return false
        const { anchorNode, anchorOffset, focusNode, focusOffset } = selection
        const model = unit === "character" ? blockCaret(e) : null
        selection.modify("extend", direction, unit)
        const unchanged = selection.focusNode === focusNode &&
            selection.focusOffset === focusOffset
        if (!selection.focusNode || !e.contains(selection.focusNode)) {
            selection.setBaseAndExtent(anchorNode, anchorOffset, focusNode, focusOffset)
            return false
        }
        if (unit === "character" && model) {
            const landed = blockCaret(e)
            if (unchanged || (landed?.block === model.block &&
                landed.textOffset === model.textOffset)) {
                // The browser cannot step across a pill's invisible chrome;
                // extend in the block text model instead.
                const [lineStart, lineEnd] = lineBounds(model.text, model.textOffset)
                const target = direction === "forward"
                    ? Math.min(lineEnd, model.textOffset + 1)
                    : Math.max(lineStart, model.textOffset - 1)
                const [node, offset] = target === model.textOffset
                    ? [focusNode, focusOffset]
                    : blockPointToDom(model.block, target)
                if (!node || !e.contains(node)) return false
                selection.setBaseAndExtent(anchorNode, anchorOffset, node, offset)
            }
        }
        revealCaret(e)
        return true
    }
    const surface = surfaceFor(e)
    if (siteKeyOnly(e) && !surface) {
        return applyToElem(e, input => {
            if (!isTextInput(input)) return false
            const { selectionStart: start, selectionEnd: end, selectionDirection } = input
            if (start === null || end === null) return false
            const focus = selectionDirection === "backward" ? start : end
            if (unit === "line")
                return dispatchSyntheticKey(e, {
                    key: direction === "forward" ? "ArrowDown" : "ArrowUp",
                    shiftKey: true,
                })
            return moveMirrorSelectionTo(e, input,
                Math.max(0, Math.min(input.value.length,
                    focus + (direction === "forward" ? 1 : -1))))
        })
    }
    if (!surface) return false
    const snap = surface.snapshot()
    const target = visualMoveTarget(snap, direction, unit)
    return surface.setSelection(snap.selection.anchor, target)
}

export const visual_forward_char = (e: HTMLElement) => visualMove(e, "forward", "character")
export const visual_backward_char = (e: HTMLElement) => visualMove(e, "backward", "character")
export const visual_next_line = (e: HTMLElement) => visualMove(e, "forward", "line")
export const visual_previous_line = (e: HTMLElement) => visualMove(e, "backward", "line")

/** Swap the active and fixed ends of an editor visual selection. */
export function visual_swap_ends(e: HTMLElement): boolean {
    if (!e) return false
    if (e.isContentEditable) {
        const selection = e.ownerDocument.getSelection()
        // Both ends must already belong to the editor: the surface maps a
        // selection whose anchor sits outside it to the caret, which would
        // turn this swap into a collapse. Keep the lane's decline.
        if (!selection?.anchorNode || !selection.focusNode ||
            !e.contains(selection.anchorNode) || !e.contains(selection.focusNode)) return false
        const surface = surfaceFor(e)
        if (!surface) {
            // A contenteditable whose block model cannot read the caret keeps
            // the pre-surface node swap.
            selection.setBaseAndExtent(
                selection.focusNode, selection.focusOffset,
                selection.anchorNode, selection.anchorOffset,
            )
            return true
        }
        const { anchor, head } = swappedSelection(surface.snapshot())
        return surface.setSelection(anchor, head)
    }
    const surface = surfaceFor(e)
    if (!surface) return false
    const { anchor, head } = swappedSelection(surface.snapshot())
    return surface.setSelection(anchor, head)
}

export function visualTextObject(
    e: HTMLElement,
    find: (text: string, caret: number) => TextPair | null,
    around: boolean,
): boolean {
    if (!e) return false
    if (e.isContentEditable) {
        // Quote and paren pairs can span blocks. The DOM surface's `text()`
        // is the same whole-editor `editorText` concatenation this lane used
        // directly, so the pair is found once and `setSelection` maps both
        // endpoints back - the one whole-document case in the visual file.
        const selection = e.ownerDocument.getSelection()
        if (!selection?.anchorNode || !selection.focusNode ||
            !e.contains(selection.focusNode)) return false
        const surface = surfaceFor(e)
        if (!surface) return false
        const range = textObjectSelection(surface.snapshot(), find, around)
        if (!range) return false
        return surface.setSelection(range.anchor, range.head)
    }
    const surface = surfaceFor(e)
    if (!surface) return false
    const range = textObjectSelection(surface.snapshot(), find, around)
    if (!range) return false
    return surface.setSelection(range.anchor, range.head)
}

function visualTextRange(
    e: HTMLElement,
    bounds: (text: string, caret: number, selected: boolean) => TextPair | null,
): boolean {
    if (!e) return false
    if (e.isContentEditable) {
        // Recorded deferral (§5.1): word objects stay block-local. The range
        // is computed over one block's raw text and written with
        // `blockPointToDom` on that block; the surface's block-scoped write
        // is a collapsed caret, and `setSelection` would buy the whole-editor
        // pass per keystroke that C2 forbids.
        const selection = e.ownerDocument.getSelection()
        if (!selection?.anchorNode || !selection.focusNode ||
            !e.contains(selection.focusNode)) return false
        const selected = !selection.isCollapsed
        const model = blockCaret(e)
        if (!model) return false
        const selectionBounds = bounds(model.text, model.textOffset, selected)
        if (!selectionBounds) return false
        const [startNode, startOffset] = blockPointToDom(model.block, selectionBounds[0])
        const [endNode, endOffset] = blockPointToDom(model.block, selectionBounds[1])
        if (!startNode || !endNode || !e.contains(startNode) || !e.contains(endNode))
            return false
        selection.setBaseAndExtent(startNode, startOffset, endNode, endOffset)
        return true
    }
    const surface = surfaceFor(e)
    if (!surface) return false
    const snap = surface.snapshot()
    const selected = snap.selection.anchor !== snap.selection.head
    const selectionBounds = bounds(snap.text(), snap.selection.head, selected)
    if (!selectionBounds) return false
    return surface.setSelection(selectionBounds[0], selectionBounds[1])
}

/** Select inside an enclosing ASCII or curly quote pair, or the next pair on this line. */
export const visual_inside_quotes = (e: HTMLElement) => visualTextObject(e, quotePair, false)
export const visual_around_quotes = (e: HTMLElement) => visualTextObject(e, quotePair, true)
export const visual_inside_parens = (e: HTMLElement) => visualTextObject(e, parenPair, false)
export const visual_around_parens = (e: HTMLElement) => visualTextObject(e, parenPair, true)

/** Single quotes: ASCII, with Jira-style curly ‘’ as their open and close. */
export const singleQuotePair = (text: string, caret: number) => quotePair(text, caret, "'")

/** Backticks have no curly variants. */
const backtickPair = (text: string, caret: number) => quotePair(text, caret, "`")

/** Select inside an enclosing single-quoted string. */
export const visual_inside_single_quotes = (e: HTMLElement) => visualTextObject(e, singleQuotePair, false)
export const visual_around_single_quotes = (e: HTMLElement) => visualTextObject(e, singleQuotePair, true)

/** A code span as rich editors render `text`: a <code> or <tt> element,
 * or the <span class="code"> that Atlassian's ADF renders its code
 * mark as - the delimiters have become the element itself. */
function isCodeSpan(node: Node): node is HTMLElement {
    return isHTMLElement(node) &&
        (node.nodeName === "CODE" || node.nodeName === "TT" ||
            (node.nodeName === "SPAN" && node.classList.contains("code")))
}

/** The code span immediately either side of a caret boundary, for a
 * selection the browser anchored on a parent element or in a text
 * node: the children around the offset, or the text node's siblings
 * at its edges. */
function caretBoundarySpan(node: Node, offset: number): HTMLElement | null {
    const candidates: Node[] = []
    if (node.nodeType === Node.ELEMENT_NODE) {
        const children = node.childNodes
        candidates.push(children[offset - 1], children[offset])
    } else {
        const length = node.nodeType === Node.TEXT_NODE
            ? node.textContent.length : 0
        if (offset === 0) candidates.push(node.previousSibling)
        if (offset === length) candidates.push(node.nextSibling)
    }
    return candidates.find((candidate): candidate is HTMLElement =>
        isHTMLElement(candidate) && isCodeSpan(candidate)) || null
}

/** The code span around the caret, if any: Jira and other rich editors
 * turn `text` into a code-marked element, so the delimiters become the
 * element itself. The caret counts as on the span when it is inside
 * it or directly before or after it, however the browser anchors the
 * selection: on the parent element between children or in the text
 * node next to the span. */
function caretCodeSpan(e: HTMLElement): HTMLElement | null {
    const selection = e.ownerDocument.getSelection()
    if (!selection?.focusNode || !e.contains(selection.focusNode)) return null
    const block = caretBlock(e)
    if (!block) return null
    let node: Node = selection.focusNode
    while (node && node !== block) {
        if (isCodeSpan(node)) return node
        node = node.parentNode
    }
    if (selection.focusNode === block || block.contains(selection.focusNode)) {
        const span = caretBoundarySpan(selection.focusNode, selection.focusOffset)
        if (span) return span
    }
    return null
}

/** The first code span starting at or after the caret, on its line -
 * the same on-line fallback the literal pairs have. */
function codeSpanAfterCaret(e: HTMLElement): HTMLElement | null {
    const model = blockCaret(e)
    if (!model) return null
    const [, lineEnd] = lineBounds(model.text, model.textOffset)
    const segments = buildBlockText(model.block).segments
    for (const code of model.block.querySelectorAll("code, tt, span.code")) {
        if (!isCodeSpan(code) || !e.contains(code)) continue
        const start = segments.find(segment => !segment.isBreak && code.contains(segment.node))
        if (!start) continue
        if (model.textOffset <= start.start && start.start < lineEnd) return code
    }
    return null
}

/** A code span as an i`/a` target: its contents, or the element itself,
 * which is what the delimiters have become. Text-level endpoints when
 * the span has text: editors such as ProseMirror map element-level ones
 * onto the span's outer boundaries and delete a neighbor's space. */
function selectCodeSpan(e: HTMLElement, span: HTMLElement, around: boolean): boolean {
    const selection = e.ownerDocument.getSelection()
    const range = e.ownerDocument.createRange()
    if (around) range.selectNode(span)
    else {
        const first = span.firstChild
        const last = span.lastChild
        if (first && first.nodeType === Node.TEXT_NODE &&
            last && last.nodeType === Node.TEXT_NODE) {
            range.setStart(first, 0)
            range.setEnd(last, last.textContent.length)
        } else range.selectNodeContents(span)
    }
    selection.removeAllRanges()
    selection.addRange(range)
    return true
}

/** i` and a`: a code span when the caret is on one; a literal backtick
 * pair otherwise, as in plain text and textareas. A caret elsewhere on
 * the line takes the first of the two the line offers: the literal
 * pair, or a code span further along. */
export function visualBackticks(e: HTMLElement, around: boolean): boolean {
    if (e?.isContentEditable) {
        // Recorded deferral (§5.1): a code span is a DOM node with no
        // offset range - `caretCodeSpan`/`selectCodeSpan` resolve the live
        // element and select its node contents. The literal backtick pair
        // below does flow through the migrated `visualTextObject`.
        const span = caretCodeSpan(e)
        if (span) return selectCodeSpan(e, span, around)
        // A literal pair, if the line has one, wins over a code span
        // further along: visualTextObject leaves the selection alone
        // when it finds none.
        if (visualTextObject(e, backtickPair, around)) return true
        const after = codeSpanAfterCaret(e)
        if (after) return selectCodeSpan(e, after, around)
        return false
    }
    return visualTextObject(e, backtickPair, around)
}

/** Select inside an enclosing backtick-quoted string. */
export const visual_inside_backticks = (e: HTMLElement) => visualBackticks(e, false)
export const visual_around_backticks = (e: HTMLElement) => visualBackticks(e, true)

/** The block object: any of (), {} or [], nested by type - a
 * deliberate superset of Vim, whose ib/ab are aliases for i(/a( only
 * and whose braces are the separate iB/aB. */
export const visual_inside_brackets = (e: HTMLElement) => visualTextObject(e, bracketPair, false)
export const visual_around_brackets = (e: HTMLElement) => visualTextObject(e, bracketPair, true)

export const visual_inside_word = (e: HTMLElement) =>
    visualTextRange(e, (text, caret, selected) => wordTextBounds(text, caret, false, false, selected))
export const visual_around_word = (e: HTMLElement) =>
    visualTextRange(e, (text, caret, selected) => wordTextBounds(text, caret, true, false, selected))
export const visual_inside_big_word = (e: HTMLElement) =>
    visualTextRange(e, (text, caret, selected) => wordTextBounds(text, caret, false, true, selected))
export const visual_around_big_word = (e: HTMLElement) =>
    visualTextRange(e, (text, caret, selected) => wordTextBounds(text, caret, true, true, selected))

/** The lines ip/ap select in a rich editor. Block boundaries and blank
 * lines both delimit paragraphs; a hard break only makes another line.
 *
 * Recorded deferral (§5.1): the paragraph objects stay module-side. Their
 * range is structural - `selectParagraphBlocks` selects between child
 * blocks on the parent element, and `editorParagraphs` treats a block
 * boundary as a paragraph delimiter, which the snapshot's newline-joined
 * text cannot express (there it is an ordinary line break). Both are node
 * shapes, not whole-editor offsets, so `setSelection` would change them. */
interface ParagraphLineSpan {
    first: EditorLine
    last: EditorLine
    blank: boolean
    wholeBlocks: boolean
    blocks: HTMLElement[]
}

function paragraphLineSpan(e: HTMLElement, around: boolean): ParagraphLineSpan | null {
    const lines = editorLines(e)
    const paragraphs = editorParagraphs(lines)
    const model = blockCaret(e)
    if (!model) return null
    const index = lineIndexAt(lines, model.block, model.textOffset)
    if (index < 0) return null
    const current = paragraphAt(paragraphs, index)
    if (!current) return null
    const position = paragraphs.indexOf(current)
    let firstParagraph = position
    let lastParagraph = position
    if (around) {
        if (current.blank) {
            // A blank run takes the paragraph after it, or before it at
            // the end of the editor.
            if (position + 1 < paragraphs.length) lastParagraph = position + 1
            else if (position > 0) firstParagraph = position - 1
        } else if (position + 1 < paragraphs.length && paragraphs[position + 1].blank) {
            lastParagraph = position + 1
        } else if (position > 0 && paragraphs[position - 1].blank) {
            firstParagraph = position - 1
        }
    }
    const span = lines.slice(
        paragraphs[firstParagraph].first,
        paragraphs[lastParagraph].last + 1,
    )
    if (!span.length) return null
    const blocks: HTMLElement[] = []
    for (const line of span)
        if (blocks[blocks.length - 1] !== line.block) blocks.push(line.block)
    return {
        first: span[0],
        last: span[span.length - 1],
        blank: current.blank,
        wholeBlocks: span.every(line => line.wholeBlock),
        blocks,
    }
}

function blockAfter(block: HTMLElement): [Node, number] | null {
    const parent = block.parentNode
    if (!parent) return null
    const index = Array.prototype.indexOf.call(parent.childNodes, block)
    return index < 0 ? null : [parent, index + 1]
}

function selectParagraphLineSpan(
    e: HTMLElement,
    span: ParagraphLineSpan,
    around: boolean,
): boolean {
    // Key-only pages read the hidden mirror's selection as character
    // offsets, so they must never get an element-level block range.
    const keyOnly = siteKeyOnly(e)
    if (span.wholeBlocks && !keyOnly) {
        if (around || span.blank) return selectParagraphBlocks(e, span.blocks)
        return selectParagraphContents(e, span.blocks)
    }
    const selection = e.ownerDocument.getSelection()
    const [startNode, startOffset] = keyOnly
        ? lineTextStart(span.first)
        : lineContentStart(span.first)
    const contentEnd = keyOnly ? lineTextEnd(span.last) : lineContentEnd(span.last)
    const wiseEnd = keyOnly ? lineTextEnd(span.last) : lineWiseEnd(span.last)
    const end = around && span.last.wholeBlock && !keyOnly
        ? blockAfter(span.last.block)
        : around ? wiseEnd : contentEnd
    const [endNode, endOffset] = end || []
    if (!selection || !startNode || !endNode ||
        !e.contains(startNode) || !e.contains(endNode)) return false
    selection.setBaseAndExtent(startNode, startOffset, endNode, endOffset)
    return true
}

function selectParagraphContents(e: HTMLElement, blocks: HTMLElement[]): boolean {
    const selection = e.ownerDocument.getSelection()
    const first = blocks[0]
    const last = blocks[blocks.length - 1]
    if (!selection || !first || !last) return false
    const [startNode, startOffset] = blockBoundary(first, false)
    const [endNode, endOffset] = unitContentEnd(last)
    if (!startNode || !endNode || !e.contains(startNode) || !e.contains(endNode))
        return false
    selection.setBaseAndExtent(startNode, startOffset, endNode, endOffset)
    return true
}

function selectParagraphBlocks(e: HTMLElement, blocks: HTMLElement[]): boolean {
    const first = blocks[0]
    const last = blocks[blocks.length - 1]
    // With no block children editorBlocks falls back to the editor
    // itself; select inside it rather than deleting the whole editor.
    if (first === e) return selectParagraphContents(e, blocks)
    const selection = e.ownerDocument.getSelection()
    const parent = first?.parentNode
    if (!selection || !first || !last || !parent || last.parentNode !== parent) return false
    const start = Array.prototype.indexOf.call(parent.childNodes, first)
    const end = Array.prototype.indexOf.call(parent.childNodes, last)
    if (start < 0 || end < start) return false
    selection.setBaseAndExtent(parent, start, parent, end + 1)
    return true
}

/** Select the current paragraph, without the blank lines around it. In
 * a rich editor the paragraph is one top-level block (or one blank run),
 * so its block survives an inner change. */
export function visual_inside_paragraph(
    e: HTMLElement,
    excludeTrailingNewline = false,
): boolean {
    if (!e) return false
    if (e.isContentEditable) {
        const span = paragraphLineSpan(e, false)
        return span ? selectParagraphLineSpan(e, span, false) : false
    }
    const surface = surfaceFor(e)
    if (!surface) return false
    const snap = surface.snapshot()
    const bounds = paragraphBounds(snap.text(), snap.selection.head, false,
        excludeTrailingNewline)
    if (!bounds) return false
    return surface.setSelection(bounds[0], bounds[1])
}

/** Select the current paragraph together with its surrounding blank
 * lines: the run after it, or the one before it at the end. */
export function visual_around_paragraph(
    e: HTMLElement,
    excludeTrailingNewline = false,
): boolean {
    if (!e) return false
    if (e.isContentEditable) {
        const span = paragraphLineSpan(e, true)
        return span ? selectParagraphLineSpan(e, span, true) : false
    }
    const surface = surfaceFor(e)
    if (!surface) return false
    const snap = surface.snapshot()
    const bounds = paragraphBounds(snap.text(), snap.selection.head, true,
        excludeTrailingNewline)
    if (!bounds) return false
    return surface.setSelection(bounds[0], bounds[1])
}

export interface LineSelection {
    anchor: number
    focus: number
    reversed?: boolean
    /** The leaf that held the caret when line mode started. Notion can
     * re-anchor an element-level selection on a wrapper afterwards. */
    root?: HTMLElement
    /** The line set captured at the start. Some editors re-render their
     * leaf DOM around the selection, so re-deriving lines mid-selection is
     * less reliable than keeping the starting structure. */
    lines?: EditorLine[]
    /** The lines came from a multi-root editor such as Notion. */
    multiRoot?: boolean
}

export const lineSelections = new WeakMap<HTMLElement, LineSelection>()

/** The active line selection for this document. Keeping a document-level
 * state covers editors such as Notion that move the recorded target from
 * an inner leaf to its wrapper after the selection is written. */
let activeLineSelection: { document: Document; state: LineSelection } | null = null

export function lineSelectionFor(e: HTMLElement): LineSelection | undefined {
    return lineSelections.get(e)
        || (activeLineSelection?.document === e.ownerDocument
            ? activeLineSelection.state
            : undefined)
}

/** Capture the internal visual-line state for a host action. The DOM
 * selection alone is not enough: `j`/`k` and the linewise commands read this
 * state. */
export function snapshotLineSelection(e: HTMLElement): LineSelection | null {
    const state = lineSelectionFor(e)
    return state ? { ...state } : null
}

/** Restore a snapshot and make it the document's active line selection.
 * Returns false when the editor has been replaced. */
export function restoreLineSelection(
    e: HTMLElement,
    snapshot: LineSelection,
): boolean {
    if (!e.isConnected) return false
    const state: LineSelection = { ...snapshot }
    lineSelections.set(e, state)
    activeLineSelection = { document: e.ownerDocument, state }
    return true
}

/** The selected line indices in document order, clamped to the current
 * number of lines: first is the topmost, last the bottommost, anchor
 * and focus keep the selection's direction. */
export function lineSelectionBounds(
    state: { anchor: number; focus: number },
    count: number,
): { first: number; last: number; anchor: number; focus: number } {
    const top = Math.max(0, count - 1)
    const clamp = (index: number) => Math.max(0, Math.min(index, top))
    const anchor = clamp(state.anchor)
    const focus = clamp(state.focus)
    return { first: Math.min(anchor, focus), last: Math.max(anchor, focus), anchor, focus }
}

function renderLineSelection(e: HTMLElement): boolean {
    const state = lineSelectionFor(e)
    if (!state) return false
    const editor = state.root || caretEditor(e)
    const backward = state.focus < state.anchor ||
        (state.focus === state.anchor && state.reversed)
    if (editor.isContentEditable) {
        // Recorded deferral (§5.1): linewise rendering is structural. Whole
        // blocks are selected between their parent's children
        // (`setBaseAndExtent(parent, start, parent, end + 1)`), hard breaks
        // need the after-the-break point, multi-root Notion leaves and the
        // Docs key-only mirror switch endpoint families. None of those are
        // whole-editor offsets, and the e2e matrix asserts the element-level
        // range shape. The line anchor/focus state above stays module-side.
        const lines = state.lines || editorLines(editor)
        const selection = editor.ownerDocument.getSelection()
        if (!selection || !lines.length) return false
        const boundary = (block: HTMLElement, after: boolean): [Node, number] => {
            const parent = block.parentNode
            const index = Array.prototype.indexOf.call(parent.childNodes, block)
            return [parent, index + (after ? 1 : 0)]
        }
        const bounds = lineSelectionBounds(state, lines.length)
        const first = lines[bounds.first]
        const last = lines[bounds.last]
        if (!first || !last) return false
        // Notion can refuse an element-level range around its only editable
        // leaf. A single selected whole line is safer as a text range.
        const textLine = state.multiRoot && first === last && first.wholeBlock
        // Key-only pages (Docs' accessibility mirror) read the selection as
        // character offsets. An element-level point around a block, or one
        // at a hard break, names the wrong characters there: the page jumps
        // to the start of the document and selects a single character.
        const keyOnly = siteKeyOnly(editor)
        const start = keyOnly
            ? lineTextStart(first)
            : textLine
                ? lineContentStart(first)
                : first.wholeBlock
                    ? boundary(first.block, false)
                    : lineWiseStart(first)
        const end = keyOnly
            ? lineTextEnd(last)
            : textLine
                ? lineContentEnd(last)
                : last.wholeBlock
                    ? boundary(last.block, true)
                    : lineWiseEnd(last)
        if (backward) selection.setBaseAndExtent(...end, ...start)
        else selection.setBaseAndExtent(...start, ...end)
        return true
    }
    const surface = surfaceFor(editor)
    if (!surface) return false
    const span = lineSelectionSpan(surface.snapshot(), state)
    if (!span) return false
    return span.backward
        ? surface.setSelection(span.to, span.from)
        : surface.setSelection(span.from, span.to)
}

/** Lines for a visual line selection. Multi-root editors such as Notion
 * get every rendered editing block, not only the focused leaf. */
function visualLineStructure(
    e: HTMLElement,
    editor: HTMLElement,
): { lines: EditorLine[]; index: number; multiRoot?: boolean } | null {
    const blocks = siteLineBlocks(e)
    if (blocks?.length) {
        const lines = blocks.flatMap(blockLines)
        const caret = editorLineAtCaret(editor)
        if (caret) {
            const line = caret.lines[caret.index]
            const index = lineIndexAt(lines, line.block, line.start)
            if (index >= 0) return { lines, index, multiRoot: true }
        }
    }
    return editorLineAtCaret(editor)
}

/** Begin selecting whole logical lines: the focus's line, extended to the
 * selection anchor's line when a character selection is active (`V` from
 * visual mode). A collapsed caret still starts on its own line. */
export function visual_line_start(e: HTMLElement): boolean {
    if (!e) return false
    let anchor = 0
    let focus = 0
    let lines: EditorLine[] | undefined
    let multiRoot = false
    const editor = caretEditor(e)
    if (editor.isContentEditable) {
        const lineCaret = visualLineStructure(e, editor)
        if (!lineCaret) return false
        focus = lineCaret.index
        anchor = focus
        lines = lineCaret.lines
        multiRoot = !!lineCaret.multiRoot
        const selection = editor.ownerDocument.getSelection()
        if (selection && !selection.isCollapsed && selection.anchorNode) {
            const index = lineIndexAtDomPoint(
                lines, selection.anchorNode, selection.anchorOffset)
            if (index >= 0) anchor = index
        }
    } else {
        const surface = surfaceFor(editor)
        if (!surface) return false
        const snap = surface.snapshot()
        const starts = lineStarts(snap.text())
        const at = (offset: number) => starts.findIndex((start, i) =>
            start <= offset && (starts[i + 1] ?? Infinity) > offset)
        const anchorIndex = at(snap.selection.anchor)
        const focusIndex = at(snap.selection.head)
        if (focusIndex < 0) return false
        focus = focusIndex
        anchor = anchorIndex < 0 ? focus : anchorIndex
    }
    const state: LineSelection = { anchor, focus, root: editor, lines, multiRoot }
    lineSelections.set(e, state)
    activeLineSelection = { document: editor.ownerDocument, state }
    return renderLineSelection(e)
}

/** The line count a line move clamps to: the captured DOM lines when the
 * selection started in a rich editor, otherwise the surface's logical
 * lines. */
function lineCountFor(editor: HTMLElement, state: LineSelection): number {
    if (state.lines) return state.lines.length
    if (editor.isContentEditable) return editorLines(editor).length
    const surface = surfaceFor(editor)
    return surface ? surface.snapshot().lines().length : 0
}

function visualLineMove(e: HTMLElement, delta: number): boolean {
    if (!e || !lineSelectionFor(e)) return false
    const state = lineSelectionFor(e)
    const editor = state.root || caretEditor(e)
    const count = lineCountFor(editor, state)
    state.focus = Math.max(0, Math.min(count - 1, state.focus + delta))
    return renderLineSelection(e)
}

export const visual_line_next = (e: HTMLElement) => visualLineMove(e, 1)
export const visual_line_previous = (e: HTMLElement) => visualLineMove(e, -1)

/** Extend a visual-line selection to the first or last line, as gg/G do
 * in Vim: the anchor stays put and only the focus moves. */
export function visual_line_motion(e: HTMLElement, motion?: string): boolean {
    if (!e || !lineSelectionFor(e)) return false
    if (motion !== "document_start" && motion !== "document_end") return false
    const state = lineSelectionFor(e)
    const editor = state.root || caretEditor(e)
    const count = lineCountFor(editor, state)
    if (!count) return false
    state.focus = motion === "document_start" ? 0 : count - 1
    return renderLineSelection(e)
}

/** Swap the active linewise endpoint without changing the selected lines. */
export function visual_line_swap_ends(e: HTMLElement): boolean {
    const state = e && lineSelectionFor(e)
    if (!state) return false
    if (state.anchor === state.focus) state.reversed = !state.reversed
    else {
        const anchor = state.anchor
        state.anchor = state.focus
        state.focus = anchor
        state.reversed = false
    }
    return renderLineSelection(e)
}

/** Convert the selected whole lines back to a characterwise selection
 * covering their text: `v` from visual-line mode, as in Vim. The last
 * line's newline is not part of a characterwise selection. */
export function visual_line_to_char(e: HTMLElement): boolean {
    const state = e && lineSelectionFor(e)
    if (!state) return false
    const editor = state.root || caretEditor(e)
    const backward = state.focus < state.anchor ||
        (state.focus === state.anchor && state.reversed)
    if (editor.isContentEditable) {
        // Recorded deferral (§5.1): the characterwise conversion keeps the
        // captured line structure and the key-only text-level endpoints; a
        // whole-document span would not reproduce hard-break or Docs shapes.
        const lines = state.lines || editorLines(editor)
        const bounds = lineSelectionBounds(state, lines.length)
        const first = lines[bounds.first]
        const last = lines[bounds.last]
        if (!first || !last) return false
        const keyOnly = siteKeyOnly(editor)
        const [startNode, startOffset] = keyOnly
            ? lineTextStart(first)
            : lineContentStart(first)
        const [endNode, endOffset] = keyOnly
            ? lineTextEnd(last)
            : lineContentEnd(last)
        if (!startNode || !endNode ||
            !startNode.isConnected || !endNode.isConnected) return false
        const selection = editor.ownerDocument.getSelection()
        if (!selection) return false
        if (backward)
            selection.setBaseAndExtent(endNode, endOffset, startNode, startOffset)
        else
            selection.setBaseAndExtent(startNode, startOffset, endNode, endOffset)
    } else {
        const surface = surfaceFor(editor)
        if (!surface) return false
        const span = lineSelectionSpan(surface.snapshot(), state, false)
        if (!span) return false
        const converted = span.backward
            ? surface.setSelection(span.to, span.from)
            : surface.setSelection(span.from, span.to)
        if (!converted) return false
    }
    lineSelections.delete(e)
    lineSelections.delete(editor)
    if (activeLineSelection?.document === editor.ownerDocument)
        activeLineSelection = null
    return true
}

export function visualWord(
    e: HTMLElement,
    direction: "forward" | "backward",
    big = false,
): boolean {
    if (!e) return false
    if (e.isContentEditable) {
        const selection = e.ownerDocument.getSelection()
        if (!selection?.anchorNode || !selection.focusNode ||
            !e.contains(selection.anchorNode) || !e.contains(selection.focusNode)) return false
        const { anchorNode, anchorOffset } = selection
        const model = blockCaret(e)
        if (!model) return false
        const point = blockWordStartTarget(e, model, direction, big)
        if (!point) return false
        const [focusNode, focusOffset] = blockPointToDom(point.block, point.offset)
        if (!focusNode || !e.contains(focusNode)) return false
        // The anchor endpoint stays where it is; only the focus moves.
        selection.setBaseAndExtent(anchorNode, anchorOffset, focusNode, focusOffset)
        revealCaret(e)
        return true
    }
    const surface = surfaceFor(e)
    if (siteKeyOnly(e) && !surface) {
        return applyToElem(e, input => {
            if (!isTextInput(input)) return false
            if (input.selectionStart === null || input.selectionEnd === null) return false
            const focus = inputCaret(input)
            const target = big
                ? vimBigWordTarget(input.value, focus, direction)
                : vimWordTarget(input.value, focus, direction)
            return moveMirrorSelectionTo(e, input, target)
        })
    }
    if (!surface) return false
    const snap = surface.snapshot()
    const focus = snap.selection.head
    const target = big
        ? vimBigWordTarget(snap.text(), focus, direction)
        : vimWordTarget(snap.text(), focus, direction)
    const { anchor, head } = extendSelection(snap, target)
    return surface.setSelection(anchor, head)
}

export const visual_forward_word = (e: HTMLElement) => visualWord(e, "forward")
export const visual_backward_word = (e: HTMLElement) => visualWord(e, "backward")
export const visual_forward_big_word = (e: HTMLElement) =>
    visualWord(e, "forward", true)
export const visual_backward_big_word = (e: HTMLElement) =>
    visualWord(e, "backward", true)

/** Read the selected editor text without changing the selection, or null
 * when the selection is collapsed or outside the editor. Shared by yank
 * and delete: Vim stores every deleted selection in the unnamed register. */
export function selectedText(e: HTMLElement): string | null {
    if (!e) return null
    if (e.isContentEditable) {
        const selection = e.ownerDocument.getSelection()
        if (!selection?.anchorNode || !selection.focusNode || selection.isCollapsed ||
            !e.contains(selection.anchorNode) || !e.contains(selection.focusNode)) return null
        return selection.toString() || null
    }
    const surface = surfaceFor(e)
    if (!surface) return null
    const snap = surface.snapshot()
    const start = Math.min(snap.selection.anchor, snap.selection.head)
    const end = Math.max(snap.selection.anchor, snap.selection.head)
    if (start === end) return null
    return snap.text().slice(start, end) || null
}

/** The pill containing the whole selection, if the selection stays inside
 * one inline token. Pills are inline tokens with non-editable hover chrome;
 * whole-token selections, and pills whose value is quoted or multi-word, are
 * ignored by the page's own delete, so those use the native channel. */
function selectedAtom(e: HTMLElement, range: Range): HTMLElement | null {
    let node: Node | null = range.commonAncestorContainer
    while (node && node !== e) {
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
                const visible = e.ownerDocument.createRange()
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

/** Delete the current editor visual selection without rewriting surrounding
 * markup, reporting the removed text for the unnamed register. */
export function visual_delete(e: HTMLElement): Register | false | Promise<Register | false> {
    if (!e) return false
    const text = selectedText(e)
    if (text === null) return false
    if (e.isContentEditable) {
        const selection = e.ownerDocument.getSelection()
        const range = selection?.rangeCount ? selection.getRangeAt(0) : null
        const atom = range ? selectedAtom(e, range) : null
        if (atom) {
            // Token editors can consume a delete key for a selection that
            // covers a whole token without editing. Delete it with the
            // native command instead, synchronously, so a following `c`
            // enters insert mode only after the token is gone.
            const html = e.innerHTML
            e.ownerDocument.execCommand("insertText", false, "")
            if (e.innerHTML === html)
                e.ownerDocument.execCommand("delete")
            if (atom.isConnected && !buildBlockText(atom).text) {
                const whole = e.ownerDocument.createRange()
                whole.selectNode(atom)
                selection?.removeAllRanges()
                selection?.addRange(whole)
                if (!e.ownerDocument.execCommand("delete"))
                    atom.remove()
            }
            const deleted = e.innerHTML !== html || !atom.isConnected ||
                !buildBlockText(atom).text
            return deleted ? { text, linewise: false } : false
        }
        return deletionOutcome(text, false, deleteRichSelection(e,
            () => e.ownerDocument.execCommand("insertText", false, "")))
    }
    const surface = surfaceFor(e)
    if (!surface) return false
    const snap = surface.snapshot()
    const start = Math.min(snap.selection.anchor, snap.selection.head)
    const end = Math.max(snap.selection.anchor, snap.selection.head)
    if (start === end) return false
    const result = surface.apply({
        from: start,
        to: end,
        text: "",
        select: { anchor: start },
        label: "d",
    })
    return result.applied ? { text, linewise: false } : false
}

/** Read the selected editor text for a clipboard yank, then collapse
 * to the yanked text's start: leaving visual mode deselects, as in Vim. */
export function visual_yank(e: HTMLElement): string | null {
    const text = selectedText(e)
    if (text === null) return null
    if (e.isContentEditable) {
        const selection = e.ownerDocument.getSelection()
        const range = selection.getRangeAt(0)
        selection.setBaseAndExtent(
            range.startContainer, range.startOffset, range.startContainer, range.startOffset)
        return text
    }
    const surface = surfaceFor(e)
    if (!surface) return null
    const snap = surface.snapshot()
    const start = Math.min(snap.selection.anchor, snap.selection.head)
    surface.setSelection(start, start)
    return text
}

/** Collapse a character selection to its own caret end, for leaving
 * visual mode without a selection. */
export function visual_deselect(e: HTMLElement): boolean {
    if (!e) return false
    if (e.isContentEditable) {
        const surface = surfaceFor(e)
        if (surface) {
            // The caret's block is the snapshot's eager O(block) read, and
            // `setCaretInBlock` writes it back without a whole-editor pass -
            // the same channel find's DOM move uses. `caretBlock.caret` is
            // exactly the focus point, the end the lane has always collapsed
            // to.
            const block = surface.snapshot().caretBlock
            if (surface.setCaretInBlock?.(block.id, block.caret)) return true
        }
        // A contenteditable whose block model cannot read the caret keeps the
        // pre-surface collapse at the focus point.
        const selection = e.ownerDocument.getSelection()
        if (!selection?.focusNode || !e.contains(selection.focusNode)) return false
        selection.collapse(selection.focusNode, selection.focusOffset)
        return true
    }
    const surface = surfaceFor(e)
    if (!surface) return false
    const head = surface.snapshot().selection.head
    return surface.setSelection(head, head)
}

/** Collapse a line selection into its focus line's start, for leaving
 * visual line mode: the block-range selection has no text-level caret of
 * its own. */
export function visual_line_deselect(e: HTMLElement): boolean {
    if (!e) return false
    const state = lineSelectionFor(e)
    const editor = state?.root || caretEditor(e)
    if (!state) return visual_deselect(editor)
    if (editor.isContentEditable) {
        // Recorded deferral (§5.1): the focus line's start needs the
        // module-side line structure. A line after a hard break starts
        // *after* the break, which `blockPointToDom`/`setCaretInBlock` cannot
        // name (they map the break offset to the point before it), and the
        // Docs key-only mirror requires text-level endpoints. The state
        // itself stays module-side; only the landing is structural.
        const lines = state.lines || editorLines(editor)
        const line = lines[lineSelectionBounds(state, lines.length).focus]
        if (!line) return false
        const [node, offset] = siteKeyOnly(editor)
            ? lineTextStart(line)
            : lineContentStart(line)
        const selection = editor.ownerDocument.getSelection()
        if (!selection || !node || !node.isConnected) return false
        selection.setBaseAndExtent(node, offset, node, offset)
        return true
    }
    const surface = surfaceFor(editor)
    if (!surface) return false
    const start = lineSelectionFocusStart(surface.snapshot(), state)
    if (start === null) return false
    return surface.setSelection(start, start)
}

/** Delete a characterwise selection before returning to insert mode,
 * with the caret where the changed text began, as in Vim. */
export function visual_change(e: HTMLElement): Register | false | Promise<Register | false> {
    if (!e) return false
    const point = e.isContentEditable ? rangeStartPoint(e) : null
    const deletion = visual_delete(e)
    if (point) keepChangeCaret(e, point, deletion)
    return deletion
}

/** The start of the selected range as a block-local point that survives
 * the deletion about to happen: everything before it is untouched, so
 * the same offset still names the change's start afterwards. */
export function rangeStartPoint(e: HTMLElement): BlockPoint | null {
    const selection = e.ownerDocument.getSelection()
    if (!selection?.rangeCount) return null
    const range = selection.getRangeAt(0)
    const caret = blockCaretAt(e, range.startContainer, range.startOffset)
    return caret ? { block: caret.block, offset: caret.textOffset } : null
}

/** Vim puts the caret where the changed text began, whatever the page's
 * own delete handler did with it: Slack's editor removes the emptied
 * code span, merges its neighbors and lands the caret after them - the
 * end of the line for one span, just before the next span for two.
 * After the edit completes, put the caret back only when the page left
 * it elsewhere, so editors that place it correctly, such as
 * ProseMirror, never see an extra selection write. */
export function keepChangeCaret(
    e: HTMLElement,
    point: BlockPoint,
    deletion: unknown,
    preferred?: { node: Node; offset: number },
) {
    const restore = () => {
        // One more page turn: the page may re-render after deleting.
        setTimeout(() => {
            if (!e.isConnected || !e.contains(point.block)) return
            // Prefer the exact text node the change started in: offset N can
            // be ambiguous at an inline boundary, and restoring the block
            // offset alone may land on the other side of a code/link span.
            if (
                preferred &&
                preferred.node.isConnected &&
                preferred.node.nodeType === Node.TEXT_NODE &&
                point.block.contains(preferred.node)
            ) {
                const node = preferred.node as Text
                const offset = Math.max(0, Math.min(preferred.offset, node.length))
                e.ownerDocument.getSelection()?.setBaseAndExtent(
                    node, offset, node, offset,
                )
                return
            }
            const caret = blockCaret(e)
            if (caret?.block === point.block && caret.textOffset === point.offset) return
            setBlockCaret(e, point)
        }, 0)
    }
    if (deletion && typeof (deletion as Promise<unknown>).then === "function")
        void (deletion as Promise<unknown>).then(restore, restore)
    else restore()
}

/** The text of a visual-line selection, each line with its newline. */
function selectedLineText(
    state: LineSelection,
    editor: HTMLElement,
): string | null {
    if (editor.isContentEditable) {
        const lines = state.lines || editorLines(editor)
        const bounds = lineSelectionBounds(state, lines.length)
        const first = lines[bounds.first]
        if (!first) return null
        return lines.slice(bounds.first, bounds.last + 1)
            .map(line => line.text + "\n")
            .join("")
    }
    const surface = surfaceFor(editor)
    if (!surface) return null
    const snap = surface.snapshot()
    const start = Math.min(snap.selection.anchor, snap.selection.head)
    const end = Math.max(snap.selection.anchor, snap.selection.head)
    if (start === end) return null
    return snap.text().slice(start, end).replace(/\n?$/, "\n")
}

/** Keep the selected rich-text line in place so replacement text stays in it. */
export function visual_line_change(e: HTMLElement): Register | false | Promise<Register | false> {
    if (!e) return false
    const state = lineSelectionFor(e)
    const editor = state?.root || caretEditor(e)
    const text = state ? selectedLineText(state, editor) : null
    if (text === null) return false
    if (!editor.isContentEditable)
        return deletionOutcome(text, true, visual_delete(editor))
    if (!state || state.anchor !== state.focus) return false
    const lines = state.lines || editorLines(editor)
    const line = lines[state.anchor]
    const selection = editor.ownerDocument.getSelection()
    if (!line || !selection?.anchorNode) return false
    // Key-only pages (Docs) read character offsets; selecting the element
    // itself would make them jump and select the wrong characters. Rich
    // editors select the line's text too: an element-level range is refused
    // by ProseMirror/Slate and can become an extra empty paragraph.
    const keyOnly = siteKeyOnly(editor)
    const [startNode, startOffset] = keyOnly
        ? lineTextStart(line)
        : lineContentStart(line)
    const [endNode, endOffset] = keyOnly
        ? lineTextEnd(line)
        : lineContentEnd(line)
    if (!startNode || !endNode ||
        !startNode.isConnected || !endNode.isConnected) return false
    selection.setBaseAndExtent(startNode, startOffset, endNode, endOffset)
    if (keyOnly) {
        const changed = editor.ownerDocument.execCommand("insertText", false, "")
        return changed ? { text, linewise: true } : false
    }
    // Use the page-first delete channel so model-owned editors (Slate) take
    // the edit; a plain contenteditable falls through to the native command.
    const changed = deleteRichSelection(editor,
        () => editor.ownerDocument.execCommand("insertText", false, ""))
        .then(result => {
            if (result) clearEmptyInlineMarks(line.block, selection)
            return result
        })
    return deletionOutcome(text, true, changed)
}

/** Delete complete selected editor lines and report them as a linewise
 * register, then leave visual-line mode through the caller's exit. */
export function visual_line_delete(e: HTMLElement): Register | false | Promise<Register | false> {
    const state = e && lineSelectionFor(e)
    if (!state) return false
    const editor = state.root || caretEditor(e)
    const text = selectedLineText(state, editor)
    if (text === null) return false
    const lines = state.lines || (editor.isContentEditable ? editorLines(editor) : [])
    const bounds = lines.length
        ? lineSelectionBounds(state, lines.length)
        : null
    const selectedBlocks = bounds
        ? lines.slice(bounds.first, bounds.last + 1).map(line => line.block)
        : []
    const result = visual_delete(editor)
    if (!editor.isContentEditable || !selectedBlocks.length)
        return deletionOutcome(text, true, result)
    return deletionOutcome(text, true, (async () => {
        const settled = await result
        // A model-owned editor can leave an emptied block behind after a
        // linewise delete. Vim removes the line, not just its text; drop
        // selected blocks that survived as empty and keep at least one.
        if (selectedBlocks.length) {
            const blocks = editorBlocks(editor)
            for (const block of selectedBlocks) {
                if (blocks.length <= 1) break
                if (!block.isConnected || !blocks.includes(block)) continue
                if (buildBlockText(block).text) continue
                block.remove()
                blocks.splice(blocks.indexOf(block), 1)
            }
        }
        return settled
    })())
}

/** Copy complete selected editor lines, with a trailing newline for
 * linewise paste, then collapse to the first selected line's start:
 * leaving visual line mode deselects, as in Vim. */
export function visual_line_yank(e: HTMLElement): string | null {
    const state = e && lineSelectionFor(e)
    if (!state) return null
    const editor = state.root || caretEditor(e)
    const text = selectedLineText(state, editor)
    if (text === null) return null
    if (editor.isContentEditable) {
        const selection = editor.ownerDocument.getSelection()
        if (!selection?.anchorNode || !selection.focusNode) return null
        const lines = state.lines || editorLines(editor)
        const bounds = lineSelectionBounds(state, lines.length)
        const first = lines[bounds.first]
        if (!first) return null
        const [node, offset] = siteKeyOnly(editor)
            ? lineTextStart(first)
            : lineContentStart(first)
        if (node && node.isConnected)
            selection.setBaseAndExtent(node, offset, node, offset)
        return text
    }
    const surface = surfaceFor(editor)
    if (!surface) return null
    const span = lineSelectionSpan(surface.snapshot(), state)
    if (!span) return null
    surface.setSelection(span.from, span.from)
    return text
}

/** Visual p over a characterwise selection: a charwise register
 * replaces the selected characters; a linewise register replaces the
 * line units the selection touches. */
export function visual_put(
    e: HTMLElement,
    text?: string,
    linewise?: boolean,
): boolean | Promise<boolean> {
    if (!e || text === undefined) return false
    if (e.isContentEditable) {
        const selection = e.ownerDocument.getSelection()
        if (!selection?.anchorNode || !selection.focusNode || selection.isCollapsed ||
            !e.contains(selection.anchorNode) || !e.contains(selection.focusNode)) return false
        if (!linewise)
            return e.ownerDocument.execCommand("insertText", false, text)
        const blocks = editorBlocks(e)
        const containing = (node: Node) =>
            blocks.findIndex(block => block === node || block.contains(node))
        const first = containing(selection.anchorNode)
        const last = containing(selection.focusNode)
        if (first < 0 || last < 0) return false
        return putOverUnits(e, text,
            lineUnitFor(blocks[Math.min(first, last)]),
            lineUnitFor(blocks[Math.max(first, last)]))
    }
    const surface = surfaceFor(e)
    if (!surface) return false
    const range = visualPutRange(surface.snapshot(), text, !!linewise)
    if (!range) return false
    const result = surface.apply({
        from: range.from,
        to: range.to,
        text: range.text,
        select: { anchor: range.from + range.text.length },
        label: "p",
    })
    return result.applied
}

/** Visual p over selected whole lines: a linewise register replaces the
 * selected units with its lines; a charwise register makes the first
 * unit its text and removes the remaining ones. */
export function visual_line_put(
    e: HTMLElement,
    text?: string,
    linewise?: boolean,
): boolean | Promise<boolean> {
    if (!e || text === undefined) return false
    const state = lineSelectionFor(e)
    if (!state) return false
    const editor = state.root || caretEditor(e)
    if (editor.isContentEditable) {
        const lines = state.lines || editorLines(editor)
        if (Math.min(state.anchor, state.focus) >= lines.length) return false
        const bounds = lineSelectionBounds(state, lines.length)
        const selected = lines.slice(bounds.first, bounds.last + 1)
        // Linewise put over a partial line still needs a line-level write
        // channel. The unit path stays exact for complete blocks.
        if (!selected.length || selected.some(line => !line.wholeBlock)) return false
        const firstUnit = lineUnitFor(selected[0].block)
        const lastUnit = lineUnitFor(selected[selected.length - 1].block)
        if (linewise) return putOverUnits(editor, text, firstUnit, lastUnit)
        if (firstUnit === lastUnit) {
            selectUnitContent(editor, firstUnit)
            return editor.ownerDocument.execCommand("insertText", false, text)
        }
        return (async () => {
            // The units after the first go first, then the first unit's
            // content becomes the register text.
            const range = editor.ownerDocument.createRange()
            const [startNode, startOffset] =
                blockBoundary(lastEditorBlock(firstUnit), true)
            const [endNode, endOffset] = unitContentEnd(lastUnit)
            range.setStart(startNode, startOffset)
            range.setEnd(endNode, endOffset)
            const selection = editor.ownerDocument.getSelection()
            selection.removeAllRanges()
            selection.addRange(range)
            if (!await deleteRichSelection(editor,
                () => editor.ownerDocument.execCommand("delete"))) return false
            // A page that re-rendered the first unit away with the rest
            // still gets the register text at the caret the deletion
            // left behind.
            if (firstUnit.isConnected) selectUnitContent(editor, firstUnit)
            return editor.ownerDocument.execCommand("insertText", false, text)
        })()
    }
    const surface = surfaceFor(editor)
    if (!surface) return false
    const snap = surface.snapshot()
    const lineCount = lineStarts(snap.text()).length
    if (Math.min(state.anchor, state.focus) >= lineCount) return false
    const span = lineSelectionSpan(snap, state)
    if (!span) return false
    const insertion = linewise
        ? text.replace(/\n$/, "") + "\n"
        : text + "\n"
    const result = surface.apply({
        from: span.from,
        to: span.to,
        text: insertion,
        select: { anchor: span.from + insertion.length },
        kind: "linewise",
        label: "p",
    })
    return result.applied
}

