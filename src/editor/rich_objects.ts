/** Rich structural text objects shared by the rich adapter: code spans and
 * paragraphs. They are DOM-shape recipes (element selection, block
 * boundaries, hard breaks), so they live beside the adapter rather than in
 * the command layer.
 */
import { isHTMLElement } from "../editor_utils"
import {
    blockBoundary,
    blockCaret,
    buildBlockText,
    caretBlock,
    editorLines,
    editorParagraphs,
    lineContentEnd,
    lineContentStart,
    lineIndexAt,
    lineTextEnd,
    lineTextStart,
    lineWiseEnd,
    paragraphAt,
    unitContentEnd,
    EditorLine,
} from "../vim/dom/model"
import { lineBounds } from "../vim/text"
import { sitePolicy } from "../vim/sites/policies"

/** A code span as rich editors render `text`: a <code> or <tt> element,
 * the <span class="code"> that Atlassian's ADF renders its code mark as,
 * or whatever site-rendered element the active site policy declares. The
 * delimiters have become the element itself. */
function isCodeSpan(editor: HTMLElement, node: Node): node is HTMLElement {
    if (!isHTMLElement(node)) return false
    if (node.nodeName === "CODE" || node.nodeName === "TT" ||
        (node.nodeName === "SPAN" && node.classList.contains("code")))
        return true
    const site = sitePolicy(editor)?.codeSpanSelector
    return !!site && !!node.matches?.(site)
}

function codeSpanQuery(editor: HTMLElement): string {
    const site = sitePolicy(editor)?.codeSpanSelector
    return ["code", "tt", "span.code", site].filter(Boolean).join(", ")
}

/** The code span immediately either side of a caret boundary, for a
 * selection the browser anchored on a parent element or in a text
 * node: the children around the offset, or the text node's siblings
 * at its edges. */
function caretBoundarySpan(
    editor: HTMLElement,
    node: Node,
    offset: number,
): HTMLElement | null {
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
        isHTMLElement(candidate) && isCodeSpan(editor, candidate)) || null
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
        if (isCodeSpan(e, node)) return node
        node = node.parentNode
    }
    if (selection.focusNode === block || block.contains(selection.focusNode)) {
        const span = caretBoundarySpan(
            e, selection.focusNode, selection.focusOffset)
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
    for (const code of model.block.querySelectorAll(codeSpanQuery(e))) {
        if (!isCodeSpan(e, code) || !e.contains(code)) continue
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
        // A site may wrap the styled string in an inner element (Notion's
        // inline code container); unwrap a single-child wrapper so the
        // range selects its text, not the layout element.
        let target = span
        while (
            target.childNodes.length === 1 &&
            target.firstElementChild &&
            target.firstElementChild.textContent === target.textContent
        ) target = target.firstElementChild as HTMLElement
        const first = target.firstChild
        const last = target.lastChild
        if (first && first.nodeType === Node.TEXT_NODE &&
            last && last.nodeType === Node.TEXT_NODE) {
            range.setStart(first, 0)
            range.setEnd(last, last.textContent.length)
        } else range.selectNodeContents(target)
    }
    selection.removeAllRanges()
    selection.addRange(range)
    return true
}

/** i` and a`: a code span when the caret is on one; a literal backtick
 * pair otherwise, as in plain text and textareas. A caret elsewhere on
 * the line takes the first of the two the line offers: the literal
 * pair, or a code span further along. */
/** A code span under the caret, if any. */
export function visualBackticksOnCaret(
    e: HTMLElement,
    around: boolean,
): boolean {
    const span = caretCodeSpan(e)
    return span ? selectCodeSpan(e, span, around) : false
}

/** The first code span later on the caret's line. */
export function visualBackticksAfterCaret(
    e: HTMLElement,
    around: boolean,
): boolean {
    const after = codeSpanAfterCaret(e)
    return after ? selectCodeSpan(e, after, around) : false
}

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
    keyOnly: boolean,
): boolean {
    // Key-only pages read the hidden mirror's selection as character
    // offsets, so they must never get an element-level block range.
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
    keyOnly = false,
): boolean {
    if (!e) return false
    const span = paragraphLineSpan(e, false)
    return span
        ? selectParagraphLineSpan(e, span, false, keyOnly)
        : false
}

/** Select the current paragraph together with its surrounding blank
 * lines: the run after it, or the one before it at the end. */
export function visual_around_paragraph(
    e: HTMLElement,
    excludeTrailingNewline = false,
    keyOnly = false,
): boolean {
    if (!e) return false
    const span = paragraphLineSpan(e, true)
    return span
        ? selectParagraphLineSpan(e, span, true, keyOnly)
        : false
}

