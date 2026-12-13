/** Visual text objects and word motions: quotes, brackets, code spans,
 * paragraphs and Vim words. These operate on the live selection for rich
 * editors and on a snapshot for flat fields; the delete/change/put family
 * lives in `visual.ts`. */
import { isHTMLElement, isTextInput } from "../../editor_utils"
import { inputCaret } from "../caret"
import {
    blockBoundary,
    blockCaret,
    blockPointToDom,
    blockWordStartTarget,
    caretBlock,
    buildBlockText,
    editorLines,
    editorParagraphs,
    lineIndexAt,
    lineWiseEnd,
    unitContentEnd,
    EditorLine,
    lineContentEnd,
    lineContentStart,
    lineTextEnd,
    lineTextStart,
    paragraphAt,
} from "../dom/model"
import { sessionFor } from "../editor_session"
import { keyOnlyInput } from "../native_lane"
import {
    TextPair,
    bracketPair,
    lineBounds,
    paragraphBounds,
    parenPair,
    quotePair,
    vimBigWordTarget,
    vimWordTarget,
    wordTextBounds,
} from "../text"
import { revealCaret } from "../reveal"
import { extendSelection, textObjectSelection } from "./selection"
import { moveMirrorSelectionTo } from "./mirror"

import { isDomEditor } from "../native_selection"
export function visualTextObject(
    e: HTMLElement,
    find: (text: string, caret: number) => TextPair | null,
    around: boolean,
): boolean {
    if (!e) return false
    if (isDomEditor(e)) {
        // Quote and paren pairs can span blocks. The DOM surface's `text()`
        // is the same whole-editor `editorText` concatenation this lane used
        // directly, so the pair is found once and `setSelection` maps both
        // endpoints back - the one whole-document case in the visual file.
        const selection = e.ownerDocument.getSelection()
        if (!selection?.anchorNode || !selection.focusNode ||
            !e.contains(selection.focusNode)) return false
        const surface = sessionFor(e).surface
        if (!surface) return false
        const range = textObjectSelection(surface.snapshot(), find, around)
        if (!range) return false
        return surface.setSelection(range.anchor, range.head)
    }
    const surface = sessionFor(e).surface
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
    if (isDomEditor(e)) {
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
    const surface = sessionFor(e).surface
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
    if (isDomEditor(e)) {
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
    const keyOnly = sessionFor(e).keyOnly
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
    if (isDomEditor(e)) {
        const span = paragraphLineSpan(e, false)
        return span ? selectParagraphLineSpan(e, span, false) : false
    }
    const surface = sessionFor(e).surface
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
    if (isDomEditor(e)) {
        const span = paragraphLineSpan(e, true)
        return span ? selectParagraphLineSpan(e, span, true) : false
    }
    const surface = sessionFor(e).surface
    if (!surface) return false
    const snap = surface.snapshot()
    const bounds = paragraphBounds(snap.text(), snap.selection.head, true,
        excludeTrailingNewline)
    if (!bounds) return false
    return surface.setSelection(bounds[0], bounds[1])
}

export function visualWord(
    e: HTMLElement,
    direction: "forward" | "backward",
    big = false,
): boolean {
    if (!e) return false
    if (isDomEditor(e)) {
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
    const native = keyOnlyInput(e, input => {
        if (!isTextInput(input)) return false
        if (input.selectionStart === null || input.selectionEnd === null) return false
        const focus = inputCaret(input)
        const target = big
            ? vimBigWordTarget(input.value, focus, direction)
            : vimWordTarget(input.value, focus, direction)
        return moveMirrorSelectionTo(e, input, target)
    })
    if (native.handled) return native.value
    const surface = sessionFor(e).surface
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
