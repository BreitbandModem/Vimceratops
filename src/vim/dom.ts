/**
 * Block model for rich-text editing: every command that needs "where am I in
 * text terms" works on the raw text of the caret's block, built by one
 * TreeWalker pass - O(block), with no whole-document selection renders.
 * Raw means: whitespace is not collapsed, hard breaks are newlines, a
 * trailing <br> and editor placeholder text are invisible, like their
 * rendering.
 */
import type { Register } from "../state"
import {
    VimMotion,
    backwardWordEndTarget,
    bracketTarget,
    firstNonBlank,
    firstWordStart,
    lineBounds,
    textLineSpans,
    vimBigWordTarget,
    vimWordTarget,
    wordEndTarget,
} from "./text"

export const blockSelector = "p,h1,h2,h3,h4,h5,h6,div,li,pre,blockquote"

/** The non-editable host above a node, if any. Query bars put chrome such
 * as a pill's remove button inside the editable root with
 * `contenteditable="false"`; that subtree is not part of the text model.
 * The nearest element declaring contenteditable wins, so an editable island
 * nested in a non-editable wrapper stays editable. */
function nonEditableHost(node: Node): Element | null {
    const element = node.nodeType === Node.ELEMENT_NODE
        ? node as Element
        : node.parentElement
    const host = element?.closest("[contenteditable]")
    return host?.getAttribute("contenteditable") === "false" ? host : null
}

/** True for a text node that renders nothing the user typed: editor
 * placeholders and word joiners used to keep inline atoms attached to
 * their neighbours. */
export function isInvisibleText(node: Text): boolean {
    return /^[\u200b\u2060]+$/.test(node.textContent)
}

/** Zero-width sentinels that an editor manages inside a larger text node.
 * Notion keeps one after a soft line break; ProseMirror uses a whole node. */
function isInvisibleChar(char: string): boolean {
    return char === "\u200b" || char === "\u2060"
}

/** The leaf blocks of an editor, ignoring non-editable chrome. A pill bar
 * can put `contenteditable="false"` containers inside the only block; those
 * must not become leaves, or the caret's real block disappears. Leaves are
 * computed among the editable candidates only, so a block is not rejected
 * merely because its descendant chrome looks like a block. */
export function editorBlocks(e: HTMLElement): HTMLElement[] {
    const candidates = Array.from(e.querySelectorAll<HTMLElement>(blockSelector))
        .filter(block => !nonEditableHost(block))
    const blocks = candidates.filter(block =>
        !candidates.some(other => other !== block && block.contains(other)))
    return blocks.length ? blocks : [e]
}

export function lineUnit(block: HTMLElement): HTMLElement {
    const item = block.closest("li")
    return item && item !== block ? item : block
}

/** A structural unit (list item) only when the whole unit is this one
 * block. A list item with several paragraphs has several Vim lines; dd on
 * one of them must not remove its siblings. */
export function lineUnitFor(block: HTMLElement): HTMLElement {
    const unit = lineUnit(block)
    if (unit === block) return block
    const blocks = editorBlocks(unit)
    return blocks.length === 1 && blocks[0] === block ? unit : block
}

/** A Vim logical line: a run of raw block text between hard breaks, plus
 * every block boundary. Soft wrapping never creates a line. */
export interface EditorLine {
    block: HTMLElement
    /** Offsets in the block's raw text, as built by buildBlockText. */
    start: number
    end: number
    text: string
    blank: boolean
    indexInBlock: number
    linesInBlock: number
    wholeBlock: boolean
    firstInBlock: boolean
    lastInBlock: boolean
}

/** Split one block's raw text into logical lines. A trailing <br> is
 * already invisible in buildBlockText, so this matches what is rendered. */
export function blockLines(block: HTMLElement): EditorLine[] {
    const { text } = buildBlockText(block)
    const spans = textLineSpans(text)
    return spans.map(([start, end], index) => ({
        block,
        start,
        end,
        text: text.slice(start, end),
        blank: !text.slice(start, end).trim(),
        indexInBlock: index,
        linesInBlock: spans.length,
        wholeBlock: spans.length === 1,
        firstInBlock: index === 0,
        lastInBlock: index === spans.length - 1,
    }))
}

/** All logical lines in the editor, in document order. */
export function editorLines(e: HTMLElement): EditorLine[] {
    const lines: EditorLine[] = []
    for (const block of editorBlocks(e)) lines.push(...blockLines(block))
    return lines
}

/** The index in `lines` of a point in a block's raw text. At a hard break
 * the offset belongs to the line that ends there, as lineBounds says. */
export function lineIndexAt(
    lines: EditorLine[],
    block: HTMLElement,
    offset: number,
): number {
    return lines.findIndex(line =>
        line.block === block && offset >= line.start && offset <= line.end)
}

/** The index in `lines` of an arbitrary DOM point. Unlike blockCaretAt it
 * works across the separate leaves of a multi-root editor (Notion), and an
 * element-level point between blocks lands on the block after it, or the
 * last line before it at the end. */
export function lineIndexAtDomPoint(
    lines: EditorLine[],
    node: Node,
    offset: number,
): number {
    const block = lines.find(line =>
        line.block === node || line.block.contains(node))?.block
    if (block) {
        const model = buildBlockText(block, { node, offset })
        if (model.caretTextOffset >= 0)
            return lineIndexAt(lines, block, model.caretTextOffset)
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return -1
    // A point on an ancestor element between its children: the first line
    // block at or after the offset, or the last one before it.
    const find = (child: Node | undefined, last: boolean): number => {
        if (!child) return -1
        const found = lines
            .map((line, index) => ({ line, index }))
            .filter(({ line }) =>
                line.block === child || line.block.contains(child) ||
                child.contains(line.block))
        return found.length
            ? (last ? found[found.length - 1] : found[0]).index
            : -1
    }
    const following = find(node.childNodes[offset], false)
    return following >= 0 ? following : find(node.childNodes[offset - 1], true)
}

/** The editor element the current selection belongs to. Notion can leave
 * the recorded focus target on its `.whenContentEditable` wrapper while
 * the real caret lives in an inner leaf; selection-anchored commands must
 * use the innermost editable element that actually contains the caret. */
export function caretEditor(e: HTMLElement): HTMLElement {
    if (e.nodeName === "INPUT" || e.nodeName === "TEXTAREA") return e
    const selection = e.ownerDocument.getSelection()
    const focusNode = selection?.focusNode
    const node = focusNode || selection?.anchorNode
    if (!node) return e
    const element = node.nodeType === Node.ELEMENT_NODE
        ? node as HTMLElement
        : node.parentElement
    const editable = element?.closest<HTMLElement>('[data-content-editable-leaf="true"]')
        || element?.closest<HTMLElement>('[contenteditable="true"]')
    if (editable) {
        // Multi-root block editors mark each editable leaf. When the leaf's
        // block container is inside one editable document, commands such as
        // j/k and linewise delete need the whole document, not the leaf:
        // return the containing editable root. Editors whose leaves are
        // separate editing hosts keep the leaf, as before.
        const block = editable.closest<HTMLElement>("[data-block-id]")
        const scope = block?.parentElement
        if (
            scope &&
            scope !== editable &&
            scope.isContentEditable &&
            scope.querySelectorAll("[data-block-id]").length > 1
        )
            return scope
        return editable
    }
    if (e.contains(node)) return e
    // An element-level selection around the editor still belongs to it.
    if (node.nodeType === Node.ELEMENT_NODE && (node as Node).contains(e)) return e
    return e
}

/** The logical line containing the caret, or null outside an editor. */
export function caretLine(e: HTMLElement): EditorLine | null {
    const editor = caretEditor(e)
    const model = blockCaret(editor)
    if (!model) return null
    const lines = editorLines(editor)
    const index = lineIndexAt(lines, model.block, model.textOffset)
    return index < 0 ? null : lines[index]
}

/** The lines around the caret and the caret's index in them. The normal
 * path is the leaf-block model; the fallback covers editors such as
 * Notion leaves that carry direct text outside any leaf-block descendant,
 * which makes blockCaret() reject an otherwise valid caret. */
export interface EditorLineCaret {
    lines: EditorLine[]
    index: number
}

export function editorLineAtCaret(e: HTMLElement): EditorLineCaret | null {
    const model = blockCaret(e)
    const lines = editorLines(e)
    if (model) {
        const index = lineIndexAt(lines, model.block, model.textOffset)
        if (index >= 0) return { lines, index }
    }
    const selection = e.ownerDocument.getSelection()
    const focusNode = selection?.focusNode
    const node = focusNode || selection?.anchorNode
    if (!node || !e.contains(node)) return null
    const offset = focusNode ? selection.focusOffset : selection.anchorOffset
    const fallback = buildBlockText(e, { node, offset })
    if (fallback.caretTextOffset < 0) return null
    const fallbackLines = blockLines(e)
    const index = lineIndexAt(fallbackLines, e, fallback.caretTextOffset)
    return index < 0 ? null : { lines: fallbackLines, index }
}

/** The caret's logical line and its text offset. The normal path uses the
 * caret's leaf block; the fallback treats the editable leaf itself as the
 * block when direct text sits outside a leaf-block descendant (Notion). */
export function lineCaretAt(e: HTMLElement): {
    lines: EditorLine[]
    index: number
    offset: number
} | null {
    const model = blockCaret(e)
    if (model) {
        const lines = blockLines(model.block)
        const index = lineIndexAt(lines, model.block, model.textOffset)
        if (index >= 0) return { lines, index, offset: model.textOffset }
    }
    const editor = caretEditor(e)
    const selection = e.ownerDocument.getSelection()
    const focusNode = selection?.focusNode
    const node = focusNode || selection?.anchorNode
    if (!node || !editor.contains(node)) return null
    const offset = focusNode ? selection.focusOffset : selection.anchorOffset
    const fallback = buildBlockText(editor, { node, offset })
    if (fallback.caretTextOffset < 0) return null
    const lines = blockLines(editor)
    const index = lineIndexAt(lines, editor, fallback.caretTextOffset)
    return index < 0 ? null : { lines, index, offset: fallback.caretTextOffset }
}

/** The DOM point immediately after the hard break at `offset` in a block's
 * raw text. blockPointToDom maps a break offset to the point before it;
 * line starts and the end of a linewise span need the point after it. */
function pointAfterBreak(block: HTMLElement, offset: number): [Node, number] {
    const { segments } = buildBlockText(block)
    const segment = segments.find(s =>
        offset >= s.start && offset < s.start + s.length)
    if (!segment) return blockBoundary(block, true)
    if (segment.isBreak) {
        if (!segment.isBr) return [segment.node, segment.offset + 1]
        const parent = segment.node.parentNode
        if (!parent) return blockBoundary(block, true)
        const index = Array.prototype.indexOf.call(parent.childNodes, segment.node)
        return index < 0 ? blockBoundary(block, true) : [parent, index + 1]
    }
    return [segment.node, segment.offset + offset - segment.start + 1]
}

/** The DOM point at the start of a line's visible content. A line that
 * starts after a break begins just after that break, including an empty
 * line before an editor's trailing <br> and placeholder. */
export function lineContentStart(line: EditorLine): [Node, number] {
    return line.start === 0
        ? blockPointToDom(line.block, 0)
        : pointAfterBreak(line.block, line.start - 1)
}

/** The DOM point at the end of a line's visible content, before any break. */
export function lineContentEnd(line: EditorLine): [Node, number] {
    return line.start === line.end
        ? lineContentStart(line)
        : blockPointToDom(line.block, line.end)
}

/** The DOM bounds of the hard break that separates a line from the line
 * before or after it. The break is located by its text segment, so a leading
 * or trailing break is found even where blockPointToDom skips it. Returns
 * null when the line has no neighbouring break on that side. */
export function lineBreakBounds(
    line: EditorLine,
    side: "before" | "after",
): [[Node, number], [Node, number]] | null {
    const offset = side === "before" ? line.start - 1 : line.end
    if (offset < 0) return null
    const { segments } = buildBlockText(line.block)
    const segment = segments.find(candidate =>
        candidate.isBreak && candidate.start === offset)
    if (!segment) return null
    if (!segment.isBr)
        return [[segment.node, segment.offset],
            [segment.node, segment.offset + 1]]
    const parent = segment.node.parentNode
    if (!parent) return null
    const index = Array.prototype.indexOf.call(parent.childNodes, segment.node)
    if (index < 0) return null
    return [[parent, index], [parent, index + 1]]
}

/** A text-level DOM point at a line's visible content start. Key-only
 * editors such as Docs read their hidden mirror's selection as character
 * offsets: an element-level point after a hard break names the wrong
 * character there. A line with no text keeps the element-level fallback. */
export function lineTextStart(line: EditorLine): [Node, number] {
    if (line.start !== line.end) {
        const { segments } = buildBlockText(line.block)
        const segment = segments.find(candidate =>
            !candidate.isBreak &&
            candidate.start <= line.start &&
            line.start < candidate.start + candidate.length)
        if (segment)
            return [segment.node, segment.offset + line.start - segment.start]
    }
    return lineContentStart(line)
}

/** A text-level DOM point at a line's visible content end, before any
 * hard break. See lineTextStart. */
export function lineTextEnd(line: EditorLine): [Node, number] {
    if (line.start !== line.end) {
        const { segments } = buildBlockText(line.block)
        let end: [Node, number] | null = null
        for (const segment of segments) {
            if (segment.start >= line.end) break
            if (segment.isBreak) continue
            end = [segment.node, segment.offset +
                Math.min(line.end - segment.start, segment.length)]
            if (segment.start + segment.length >= line.end) break
        }
        if (end) return end
    }
    return lineContentEnd(line)
}

/** Start of a line for linewise selection/deletion: a last line includes
 * the break before it, as Vim includes the line ending. */
export function lineWiseStart(line: EditorLine): [Node, number] {
    if (line.lastInBlock && !line.firstInBlock)
        return blockPointToDom(line.block, line.start - 1)
    return lineContentStart(line)
}

/** End of a line for linewise selection/deletion: a non-last line includes
 * the break after it; a last line stops at its content end. */
export function lineWiseEnd(line: EditorLine): [Node, number] {
    return line.lastInBlock
        ? lineContentEnd(line)
        : pointAfterBreak(line.block, line.end)
}

/** A Vim paragraph in a rich editor: a run of non-blank lines within one
 * block, or a run of blank lines across empty blocks. Block boundaries
 * delimit paragraphs exactly like a blank line does in a textarea. */
export interface EditorParagraph {
    first: number
    last: number
    blank: boolean
}

export function editorParagraphs(lines: EditorLine[]): EditorParagraph[] {
    const paragraphs: EditorParagraph[] = []
    let previous: EditorLine | null = null
    for (let i = 0; i < lines.length; i++) {
        const line = lines[i]
        const starts =
            !previous ||
            line.blank !== previous.blank ||
            (!line.blank && line.block !== previous.block)
        if (starts)
            paragraphs.push({ first: i, last: i, blank: line.blank })
        else
            paragraphs[paragraphs.length - 1].last = i
        previous = line
    }
    return paragraphs
}

/** The paragraph containing a line index, or null. */
export function paragraphAt(
    paragraphs: EditorParagraph[],
    index: number,
): EditorParagraph | null {
    return paragraphs.find(paragraph =>
        index >= paragraph.first && index <= paragraph.last) || null
}

export function blockBoundary(block: HTMLElement, after: boolean): [Node, number] {
    const walker = block.ownerDocument.createTreeWalker(block, NodeFilter.SHOW_TEXT)
    let first: Text | null = null
    let last: Text | null = null
    while (walker.nextNode()) {
        const text = walker.currentNode as Text
        if (!text.length || isPlaceholderText(text) || isInvisibleText(text)) continue
        if (nonEditableHost(text)) continue
        first = first || text
        last = text
    }
    if (after)
        return last ? [last, last.length] : [block, block.childNodes.length]
    return first ? [first, 0] : [block, 0]
}

/** Drop inline marks emptied by a line change. Selecting only the line's
 * text keeps model-owned editors from producing an extra empty block, but a
 * plain contenteditable leaves an empty <strong>/<em> wrapper behind and the
 * replacement inherits that mark. */
export function clearEmptyInlineMarks(
    block: HTMLElement,
    selection: Selection | null | undefined,
): void {
    let removed = false
    for (const mark of Array.from(block.querySelectorAll(
        "strong, b, em, i, u, s, strike, del, code, span",
    ))) {
        if (mark.textContent?.length) continue
        if (mark.getAttribute("contenteditable") === "false") continue
        if (mark.querySelector('[contenteditable="false"]')) continue
        mark.remove()
        removed = true
    }
    if (!removed || block.textContent?.length) return
    const [node, offset] = blockBoundary(block, false)
    selection?.setBaseAndExtent(node, offset, node, offset)
}

/** Zero-width placeholder that rich editors insert and manage themselves,
 * e.g. ProseMirror's caret hack after a trailing hard break in Firefox.
 * Editing it desynchronizes the editor's DOM from its internal model. */
const placeholderChar = "\u200b"

export function isPlaceholderText(node: Text): boolean {
    return node.textContent === placeholderChar
}

export function lastEditorBlock(container: HTMLElement): HTMLElement {
    const blocks = editorBlocks(container)
    return blocks[blocks.length - 1] || container
}

export function firstEditorBlock(container: HTMLElement): HTMLElement {
    const blocks = editorBlocks(container)
    return blocks[0] || container
}

/** Range end for deleting a whole unit. Text end when the unit ends with
 * text: Firefox strips neighboring whitespace at element-level delete
 * endpoints. Element end after trailing hard breaks and editor placeholders
 * so they are removed with the unit instead of leaking into the block above. */
export function unitContentEnd(unit: HTMLElement): [Node, number] {
    const [node, offset] = blockBoundary(unit, true)
    return node !== unit && node === unit.lastChild
        ? [node, offset]
        : [unit, unit.childNodes.length]
}

/** A block with no visible text. Editor placeholder text does not count:
 * this is what a page's Enter at the start of a line opens above the
 * pushed-down text. */
export function blockIsEmpty(block: HTMLElement): boolean {
    return !buildBlockText(block).text.trim()
}

/** A unit whose blocks all have no visible text. */
export function unitIsEmpty(unit: HTMLElement): boolean {
    return editorBlocks(unit).every(blockIsEmpty)
}

/**
 * The line immediately above a block, but only when pressing Enter at its end
 * will create a new line in the same context. Reaching from a paragraph into
 * the end of a preceding list or table would create the wrong kind of block.
 */
export function previousLineBlock(e: HTMLElement, block: HTMLElement): HTMLElement | null {
    const listItem = block.closest("li")
    if (listItem && listItem !== e) {
        const previousItem = listItem.previousElementSibling
        return previousItem?.tagName === "LI" ? lastEditorBlock(previousItem as HTMLElement) : null
    }
    const blocks = editorBlocks(e)
    const index = blocks.indexOf(block)
    if (index <= 0) return null
    const previous = blocks[index - 1]
    if (previous.closest("li,table")) return null
    return previous
}

export interface BlockSegment {
    node: Node
    start: number
    length: number
    /** A break: a `<br>` element or a literal `\n` in a text node. */
    isBreak: boolean
    /** The break is a `<br>` element rather than a newline character. */
    isBr: boolean
    /** Node-local offset of the segment's first character (text nodes). */
    offset: number
    /** Skipped non-editable or invisible content precedes this segment, so
     * a text offset on the boundary belongs to the preceding text node. */
    gapBefore?: boolean
}

export interface BlockCaretModel {
    block: HTMLElement
    text: string
    textOffset: number
    focusNode: Node
    focusOffset: number
}

export interface BlockPoint {
    block: HTMLElement
    offset: number
}

export function buildBlockText(
    block: HTMLElement,
    caret?: { node: Node; offset: number },
): { text: string; segments: BlockSegment[]; caretTextOffset: number } {
    const segments: BlockSegment[] = []
    let caretTextOffset = -1
    let length = 0
    let gap = false
    /** Walk a text node: literal newlines are hard breaks (Notion stores a
     * soft line that way), and editor-managed zero-width sentinels are
     * invisible. Both need their own mapping to DOM offsets. */
    const walkText = (text: Text) => {
        const data = text.textContent ?? ""
        // An empty text node is not invisible content: it keeps a trailing
        // <br> from being dropped, matching editors that leave one behind
        // when they split a text node at a soft break.
        if (!data.length) {
            if (caret && caret.node === text) caretTextOffset = length
            segments.push({
                node: text, start: length, length: 0,
                isBreak: false, isBr: false, offset: 0,
                gapBefore: gap,
            })
            gap = false
            return
        }
        const base = length
        const caretOffset = caret && caret.node === text ? caret.offset : -1
        let local = 0
        let runStart = -1
        let runLength = 0
        let runTextStart = 0
        const flush = () => {
            if (runStart < 0) return
            segments.push({
                node: text, start: base + runTextStart, length: runLength,
                isBreak: false, isBr: false, offset: runStart,
                gapBefore: gap,
            })
            gap = false
            runStart = -1
            runLength = 0
        }
        for (let index = 0; index < data.length; index++) {
            if (index === caretOffset) caretTextOffset = base + local
            const char = data[index]
            if (char === "\n") {
                flush()
                segments.push({
                    node: text, start: base + local, length: 1,
                    isBreak: true, isBr: false, offset: index,
                    gapBefore: gap,
                })
                gap = false
                local += 1
                continue
            }
            if (isInvisibleChar(char)) {
                flush()
                continue
            }
            if (runStart < 0) {
                runStart = index
                runTextStart = local
            }
            runLength += 1
            local += 1
        }
        if (caretOffset >= 0 && caretOffset >= data.length)
            caretTextOffset = base + local
        flush()
        length = base + local
    }
    const walk = (node: Node) => {
        if (node.nodeType === Node.TEXT_NODE) {
            const text = node as Text
            if (isPlaceholderText(text) || isInvisibleText(text)) {
                if (caret && node === caret.node) caretTextOffset = length
                gap = true
                return
            }
            walkText(text)
            return
        }
        if (node.nodeType === Node.ELEMENT_NODE) {
            const element = node as Element
            if (nonEditableHost(element)) {
                if (caret && node === caret.node) caretTextOffset = length
                gap = true
                return
            }
            if (element.nodeName === "BR") {
                if (caret && node === caret.node) caretTextOffset = length
                segments.push({
                    node, start: length, length: 1,
                    isBreak: true, isBr: true, offset: 0,
                    gapBefore: gap,
                })
                gap = false
                length += 1
                return
            }
            const children = element.childNodes
            for (let i = 0; i < children.length; i++) {
                if (caret && node === caret.node && i === caret.offset)
                    caretTextOffset = length
                walk(children[i])
            }
            if (caret && node === caret.node && caret.offset === children.length)
                caretTextOffset = length
        }
    }
    walk(block)
    // A single trailing <br> renders no line of its own; a trailing newline
    // character does (Notion keeps the caret on that blank line).
    if (segments.length && segments[segments.length - 1].isBr) {
        segments.pop()
        length -= 1
    }
    if (caretTextOffset > length) caretTextOffset = length
    let text = ""
    for (const segment of segments)
        text += segment.isBreak
            ? "\n"
            : (segment.node as Text).data.slice(
                segment.offset, segment.offset + segment.length)
    return { text, segments, caretTextOffset }
}

/** A DOM point mapped onto the block model: the point unchanged when a
 * block contains it, otherwise - rich editors rewrite the DOM around
 * the caret when they apply their own formatting, and the selection can
 * come back re-anchored on an element above every block, the host or a
 * wrapper, at an offset between its children - the first block at or
 * after that child offset, or the last one before it. No block's walk
 * ever visits such an element itself. */
function mapPoint(
    blocks: HTMLElement[],
    node: Node,
    offset: number,
): { node: Node; offset: number } | null {
    if (blocks.some(block => block === node || block.contains(node)) ||
        node.nodeType !== Node.ELEMENT_NODE)
        return { node, offset }
    const anchor = node as Element
    const inside = (child: Node | undefined, last: boolean): HTMLElement | undefined => {
        if (!child) return undefined
        const found = blocks.filter(block => block === child || child.contains(block))
        return last ? found[found.length - 1] : found[0]
    }
    const following = inside(anchor.childNodes[offset], false)
    if (following) return { node: following, offset: 0 }
    const preceding = inside(anchor.childNodes[offset - 1], true)
    return preceding ? { node: preceding, offset: preceding.childNodes.length } : null
}

/** The selection's focus mapped onto the block model, when it is in e. */
function caretPoint(
    e: HTMLElement,
    blocks: HTMLElement[],
): { node: Node; offset: number } | null {
    const selection = e.ownerDocument.getSelection()
    if (!selection?.focusNode || !e.contains(selection.focusNode)) return null
    return mapPoint(blocks, selection.focusNode, selection.focusOffset)
}

/** The leaf block containing the caret's focus, or null. */
export function caretBlock(e: HTMLElement): HTMLElement | null {
    const blocks = editorBlocks(e)
    const point = caretPoint(e, blocks)
    if (!point) return null
    return blocks.find(block => block === point.node || block.contains(point.node)) || null
}

/** The caret model for an arbitrary DOM point in e: its block, that
 * block's raw text and the point's offset within it. */
export function blockCaretAt(e: HTMLElement, node: Node, offset: number): BlockCaretModel | null {
    if (!e.contains(node)) return null
    const blocks = editorBlocks(e)
    const point = mapPoint(blocks, node, offset)
    if (!point) return null
    const block = blocks.find(b => b === point.node || b.contains(point.node))
    if (!block) return null
    const model = buildBlockText(block, point)
    if (model.caretTextOffset < 0) return null
    return {
        block,
        text: model.text,
        textOffset: model.caretTextOffset,
        focusNode: node,
        focusOffset: offset,
    }
}

/** The caret as its block, that block's raw text and the offset within it. */
export function blockCaret(e: HTMLElement): BlockCaretModel | null {
    const selection = e.ownerDocument.getSelection()
    if (!selection?.focusNode || !e.contains(selection.focusNode)) return null
    return blockCaretAt(e, selection.focusNode, selection.focusOffset)
}

/** DOM position for an offset in a block's raw text. */
export function blockPointToDom(block: HTMLElement, offset: number): [Node, number] {
    const { text, segments } = buildBlockText(block)
    if (offset <= 0) {
        const first = segments[0]
        // A leading break starts the block's blank first line; the point at
        // offset zero is before it, not at the first text node after it.
        return !first || first.isBreak ? [block, 0] : [first.node, first.offset]
    }
    if (offset >= text.length) {
        const last = segments[segments.length - 1]
        if (last && !last.isBreak)
            return [last.node, last.offset + last.length]
        return blockBoundary(block, true)
    }
    for (let index = 0; index < segments.length; index++) {
        const segment = segments[index]
        if (segment.isBreak) {
            if (offset < segment.start + segment.length) {
                if (!segment.isBr)
                    return [segment.node, segment.offset]
                const parent = segment.node.parentNode
                return [parent, Array.prototype.indexOf.call(parent.childNodes, segment.node)]
            }
            continue
        }
        const end = segment.start + segment.length
        if (offset < end)
            return [segment.node, segment.offset + offset - segment.start]
        // A boundary followed by skipped chrome belongs to the preceding
        // text, so a selection ending on a pill's last character does not
        // swallow the pill's remove control.
        if (offset === end && segments[index + 1]?.gapBefore)
            return [segment.node, segment.offset + segment.length]
    }
    return blockBoundary(block, true)
}

/** Place the collapsed caret at a block-local point. */
export function setBlockCaret(e: HTMLElement, point: BlockPoint): boolean {
    const [node, offset] = blockPointToDom(point.block, point.offset)
    if (!node || !e.contains(node)) return false
    const selection = e.ownerDocument.getSelection()
    selection.setBaseAndExtent(node, offset, node, offset)
    return true
}

/** Raw text of the whole editor, block texts joined by newlines, and
 * the block start offsets that map offsets back to blocks. */
export interface EditorText {
    text: string
    blocks: HTMLElement[]
    blockStarts: number[]
}

/**
 * Raw text of the whole editor, built from block texts joined by newlines.
 * One TreeWalker per block, no selection renders. Serves the few semantics
 * that span blocks (quote and paren pairs, %) which block-local text cannot
 * express. Offsets in this text map back to blocks via blockStarts.
 */
export function editorText(e: HTMLElement): EditorText {
    const blocks = editorBlocks(e)
    const blockStarts: number[] = []
    let text = ""
    for (const block of blocks) {
        blockStarts.push(text.length)
        text += buildBlockText(block).text + "\n"
    }
    return { text, blocks, blockStarts }
}

/** The caret model extended with its offset in the whole-editor text. */
export function editorTextModel(
    e: HTMLElement,
    model: BlockCaretModel,
): EditorText & { caret: number } | null {
    const global = editorText(e)
    const index = global.blocks.indexOf(model.block)
    if (index < 0) return null
    return { ...global, caret: global.blockStarts[index] + model.textOffset }
}

/** Map an offset in the whole-editor raw text to a block-local point. */
export function globalPoint(
    global: EditorText,
    offset: number,
): BlockPoint {
    let index = 0
    for (let i = 0; i < global.blockStarts.length; i++) {
        if (global.blockStarts[i] <= offset) index = i
        else break
    }
    const block = global.blocks[index]
    const text = buildBlockText(block).text
    return { block, offset: Math.max(0, Math.min(offset - global.blockStarts[index], text.length)) }
}

/** The offset in the whole-editor text of a DOM point in e. */
export function globalOffset(
    e: HTMLElement,
    global: EditorText,
    node: Node,
    offset: number,
): number | null {
    const caret = blockCaretAt(e, node, offset)
    if (!caret) return null
    const index = global.blocks.indexOf(caret.block)
    return index < 0 ? null : global.blockStarts[index] + caret.textOffset
}

/** DOM position for an offset in the whole-editor raw text. */
export function globalPointToDom(
    global: EditorText,
    offset: number,
): [Node, number] {
    const point = globalPoint(global, offset)
    return blockPointToDom(point.block, point.offset)
}

/** Vim e/E: end of the next word, crossing blocks when this one runs out. */
export function blockWordEndTarget(
    e: HTMLElement,
    model: BlockCaretModel,
    big: boolean,
): BlockPoint | null {
    const blocks = editorBlocks(e)
    let index = blocks.indexOf(model.block)
    if (index < 0) return null
    let text = model.text
    let caret = model.textOffset
    while (index < blocks.length) {
        const target = wordEndTarget(text, caret, big)
        if (target !== caret) return { block: blocks[index], offset: target }
        index++
        if (index >= blocks.length) break
        text = buildBlockText(blocks[index]).text
        caret = 0
    }
    return null
}

/** Vim ge/gE: end of the previous word, crossing blocks backward. */
export function blockBackwardWordEndTarget(
    e: HTMLElement,
    model: BlockCaretModel,
    big: boolean,
): BlockPoint | null {
    const blocks = editorBlocks(e)
    let index = blocks.indexOf(model.block)
    if (index < 0) return null
    let text = model.text
    let caret = model.textOffset
    while (index >= 0) {
        const target = backwardWordEndTarget(text, caret, big)
        if (target !== caret) return { block: blocks[index], offset: target }
        index--
        if (index < 0) break
        text = buildBlockText(blocks[index]).text
        caret = text.length
    }
    return null
}

/** Vim w/b: start of the next or previous word, crossing blocks when this
 * one has none. w in the caret's block consumes the word under the caret
 * first; crossed-into blocks are searched from their edge. w only lands on
 * word starts and falls back to the end of the last block when no later
 * word exists, as Vim's w on the last line. */
export function blockWordStartTarget(
    e: HTMLElement,
    model: BlockCaretModel,
    direction: "forward" | "backward",
    big = false,
): BlockPoint | null {
    const blocks = editorBlocks(e)
    const index = blocks.indexOf(model.block)
    if (index < 0) return null
    const wordTarget = big ? vimBigWordTarget : vimWordTarget
    const target = wordTarget(model.text, model.textOffset, direction)
    if (direction === "backward") {
        if (target !== model.textOffset)
            return { block: model.block, offset: target }
        for (let i = index - 1; i >= 0; i--) {
            const text = buildBlockText(blocks[i]).text
            const previous = wordTarget(text, text.length, "backward")
            if (previous !== text.length) return { block: blocks[i], offset: previous }
        }
        return null
    }
    if (target < model.text.length)
        return { block: model.block, offset: target }
    for (let i = index + 1; i < blocks.length; i++) {
        const text = buildBlockText(blocks[i]).text
        const next = firstWordStart(text)
        if (next < text.length) return { block: blocks[i], offset: next }
    }
    const last = blocks[blocks.length - 1]
    return { block: last, offset: buildBlockText(last).text.length }
}

/** Vim { and }: start of this or the neighbouring paragraph. Paragraphs
 * are delimited by blank lines or by a block boundary in rich editors. */
export function blockParagraphTarget(
    e: HTMLElement,
    model: BlockCaretModel,
    direction: "forward" | "backward",
): BlockPoint | null {
    const lines = editorLines(e)
    const paragraphs = editorParagraphs(lines)
    const index = lineIndexAt(lines, model.block, model.textOffset)
    if (index < 0) return null
    const current = paragraphAt(paragraphs, index)
    if (!current) return null
    const firstPoint = (paragraph: EditorParagraph): BlockPoint => ({
        block: lines[paragraph.first].block,
        offset: lines[paragraph.first].start,
    })
    if (direction === "forward") {
        const next = paragraphs[paragraphs.indexOf(current) + 1]
        if (next) return firstPoint(next)
        const last = lines[lines.length - 1]
        return { block: last.block, offset: last.end }
    }
    // Already at the start of this paragraph: the previous paragraph's
    // start instead.
    const line = lines[index]
    if (index > current.first || model.textOffset > line.start)
        return firstPoint(current)
    const previous = paragraphs[paragraphs.indexOf(current) - 1]
    return previous
        ? firstPoint(previous)
        : firstPoint(paragraphs[0])
}

/** Vim C-u and C-d: ten leaf blocks up or down. */
export function blockHalfPagePoint(
    e: HTMLElement,
    model: BlockCaretModel,
    delta: number,
): BlockPoint | null {
    const blocks = editorBlocks(e)
    const index = blocks.findIndex(block =>
        block === model.block || block.contains(model.block))
    if (index < 0) return null
    const target = index + delta
    if (target < 0) return { block: blocks[0], offset: 0 }
    if (target >= blocks.length) {
        const last = blocks[blocks.length - 1]
        return { block: last, offset: buildBlockText(last).text.length }
    }
    return { block: blocks[target], offset: 0 }
}

/** Block-local target for a motion of the block-local family. */
export function blockMotionTarget(
    e: HTMLElement,
    model: BlockCaretModel,
    motion: VimMotion | string,
): BlockPoint | null {
    switch (motion) {
        case "line_start":
            return { block: model.block, offset: lineBounds(model.text, model.textOffset)[0] }
        case "line_first_nonblank": {
            const [start, end] = lineBounds(model.text, model.textOffset)
            return { block: model.block, offset: firstNonBlank(model.text, start, end) }
        }
        case "line_end":
            return { block: model.block, offset: lineBounds(model.text, model.textOffset)[1] }
        case "big_word":
            return blockWordStartTarget(e, model, "forward", true)
        case "backward_big_word":
            return blockWordStartTarget(e, model, "backward", true)
        case "word_end":
        case "big_word_end":
            return blockWordEndTarget(e, model, motion === "big_word_end")
        case "backward_word_end":
        case "backward_big_word_end":
            return blockBackwardWordEndTarget(e, model, motion === "backward_big_word_end")
        case "previous_paragraph":
            return blockParagraphTarget(e, model, "backward")
        case "next_paragraph":
            return blockParagraphTarget(e, model, "forward")
        case "half_page_up":
            return blockHalfPagePoint(e, model, -10)
        case "half_page_down":
            return blockHalfPagePoint(e, model, 10)
        case "matching_bracket": {
            // Pairs can span blocks: search the whole-editor raw text.
            const global = editorTextModel(e, model)
            if (!global) return null
            const target = bracketTarget(global.text, global.caret)
            return target === null ? null : globalPoint(global, target)
        }
        case "document_start":
            return { block: editorBlocks(e)[0], offset: 0 }
        case "document_end": {
            const blocks = editorBlocks(e)
            const last = blocks[blocks.length - 1]
            return { block: last, offset: buildBlockText(last).text.length }
        }
        default:
            return null
    }
}

/** One key to dispatch synthetically. `key` is the DOM key value; the
 * legacy fields are derived when omitted. */
export interface SyntheticKey {
    key: string
    code?: string
    keyCode?: number
    which?: number
    ctrlKey?: boolean
    altKey?: boolean
    shiftKey?: boolean
    metaKey?: boolean
    /** Override the keypress decision: printables send one by default. */
    keypress?: boolean
    /** Send a single event type instead of the full keydown/keyup pair. */
    kind?: "keydown" | "keypress" | "keyup"
}

const namedKeyCodes: Record<string, number> = {
    Backspace: 8,
    Tab: 9,
    Enter: 13,
    Escape: 27,
    " ": 32,
    PageUp: 33,
    PageDown: 34,
    End: 35,
    Home: 36,
    ArrowLeft: 37,
    ArrowUp: 38,
    ArrowRight: 39,
    ArrowDown: 40,
    Delete: 46,
}

const namedKeyCodesOnMac: Record<string, number> = {
    Home: 37,
    End: 39,
}

function legacyKeyCode(key: string): number | undefined {
    if (namedKeyCodes[key] !== undefined) {
        // Docs' accessibility surface expects the legacy Home/End codes on
        // macOS; the Vim-For-Docs recipe swaps them for the arrow codes.
        return /Mac|iPod|iPhone|iPad/.test(navigator.platform)
            ? namedKeyCodesOnMac[key] ?? namedKeyCodes[key]
            : namedKeyCodes[key]
    }
    return key.length === 1 ? key.toUpperCase().charCodeAt(0) : undefined
}

function keyCodeName(key: string): string {
    if (key.length !== 1) return key
    if (/[a-z]/i.test(key)) return "Key" + key.toUpperCase()
    if (/[0-9]/.test(key)) return "Digit" + key
    if (key === " ") return "Space"
    return key
}

/** Pick the element a synthetic key belongs to. The focused element wins,
 * as it does for a real key; hidden editors whose document lost focus get
 * it back first, because their handlers gate on document focus. */
function syntheticKeyTarget(
    e: HTMLElement,
    override?: HTMLElement,
): HTMLElement {
    if (override) return override
    const focus = e.ownerDocument.activeElement as HTMLElement | null
    if (focus && (focus === e || e.contains(focus))) return focus
    if (e.isContentEditable && typeof e.focus === "function") e.focus()
    return e
}

type PageKeyDispatcher = (
    target: HTMLElement,
    type: string,
    init: Record<string, unknown>,
    keyCode: number | undefined,
    which: number | undefined,
) => boolean

type PageInputDispatcher = (target: HTMLElement, text: string) => boolean

const pageKeyDispatchers = new WeakMap<object, PageKeyDispatcher>()

/** A key dispatcher compiled in the page's realm. A function created in the
 * content realm is invisible to page listeners as far as its own keyCode and
 * view properties are concerned; Vim-For-Docs's working Docs channel relies
 * on page-realm events (see doc/editor-adapters/site-spikes.md §2f). */
function pageKeyDispatcher(
    win: Window & typeof globalThis,
): PageKeyDispatcher | null {
    const scope = (win as any).wrappedJSObject ?? win
    const cached = pageKeyDispatchers.get(scope)
    if (cached) return cached
    const evalInPage = scope.eval
    if (typeof evalInPage !== "function") return null
    try {
        const dispatcher = evalInPage(`(function (target, type, init, keyCode, which) {
            init.view = window
            const event = new KeyboardEvent(type, init)
            try {
                Object.defineProperties(event, {
                    keyCode: { get: function () { return keyCode } },
                    which: { get: function () { return which } },
                })
            } catch (e) {}
            target.dispatchEvent(event)
            return event.defaultPrevented
        })`)
        if (typeof dispatcher !== "function") return null
        pageKeyDispatchers.set(scope, dispatcher)
        return dispatcher
    } catch (_) {
        return null
    }
}

const pageInputDispatchers = new WeakMap<object, PageInputDispatcher>()

function pageInputDispatcher(
    win: Window & typeof globalThis,
): PageInputDispatcher | null {
    const scope = (win as any).wrappedJSObject ?? win
    const cached = pageInputDispatchers.get(scope)
    if (cached) return cached
    const evalInPage = scope.eval
    if (typeof evalInPage !== "function") return null
    try {
        const dispatcher = evalInPage(`(function (target, text) {
            const dataTransfer = new DataTransfer()
            dataTransfer.setData("text/plain", text)
            const event = new InputEvent("beforeinput", {
                inputType: "insertReplacementText",
                data: text,
                dataTransfer: dataTransfer,
                bubbles: true,
                cancelable: true,
                composed: true,
            })
            target.dispatchEvent(event)
            return event.defaultPrevented
        })`)
        if (typeof dispatcher !== "function") return null
        pageInputDispatchers.set(scope, dispatcher)
        return dispatcher
    } catch (_) {
        return null
    }
}

function dispatchKeyLike(
    win: Window & typeof globalThis,
    target: HTMLElement,
    type: string,
    spec: SyntheticKey,
    keyCode: number | undefined,
    which: number | undefined,
): boolean {
    const dispatcher = pageKeyDispatcher(win)
    if (dispatcher) {
        try {
            return dispatcher(target, type, {
                key: spec.key,
                code: spec.code ?? keyCodeName(spec.key),
                bubbles: true,
                cancelable: true,
                composed: true,
                ctrlKey: !!spec.ctrlKey,
                altKey: !!spec.altKey,
                shiftKey: !!spec.shiftKey,
                metaKey: !!spec.metaKey,
            }, keyCode, which)
        } catch (_) {
            // Fall through to the content-realm construction.
        }
    }
    return !target.dispatchEvent(
        syntheticKeyEvent(win, type, spec, keyCode, which),
    )
}

function syntheticKeyEvent(
    win: Window & typeof globalThis,
    type: string,
    spec: SyntheticKey,
    keyCode: number | undefined,
    which: number | undefined,
): Event {
    // The content script's own constructor, as Vim-For-Docs uses: a
    // page-realm constructor reached through the Xray wrapper loses the
    // legacy code patch and the page's view identity.
    const KeyboardEventCtor = typeof KeyboardEvent !== "undefined"
        ? KeyboardEvent
        : win.KeyboardEvent
    const event = new KeyboardEventCtor(type, {
        key: spec.key,
        code: spec.code ?? keyCodeName(spec.key),
        keyCode,
        which,
        bubbles: true,
        cancelable: true,
        composed: true,
        view: win,
        ctrlKey: !!spec.ctrlKey,
        altKey: !!spec.altKey,
        shiftKey: !!spec.shiftKey,
        metaKey: !!spec.metaKey,
    })
    // Firefox ignores keyCode/which in the init dict and exposes them as
    // getter-only prototype properties. Vim-For-Docs's Apache-2.0 recipe
    // shadows them with own accessors; a failure here leaves the event
    // constructible, just without legacy codes.
    try {
        Object.defineProperties(event, {
            keyCode: { get: () => keyCode },
            which: { get: () => which },
        })
    } catch (_) {}
    return event
}

function modifierNames(spec: SyntheticKey): string[] {
    const names: string[] = []
    if (spec.ctrlKey) names.push("Control")
    if (spec.altKey) names.push("Alt")
    if (spec.metaKey) names.push("Meta")
    if (spec.shiftKey) names.push("Shift")
    return names
}

/** Dispatch a keydown/keyup pair, plus keypress for printables, with the
 * legacy keyCode/which fields, the page's own realm and `view`, modifier
 * keydowns, and focus discipline for hidden editors. Returns whether the
 * page canceled the main keydown, exactly as before; callers that can read
 * the page's effect should still verify it. */
export function dispatchSyntheticKey(
    e: HTMLElement,
    key: string | SyntheticKey,
    shift = false,
    targetOverride?: HTMLElement,
): boolean {
    const spec: SyntheticKey = typeof key === "string"
        ? { key, shiftKey: shift }
        : { ...key }
    const win = e.ownerDocument.defaultView
    if (!win?.KeyboardEvent) return false
    const target = syntheticKeyTarget(e, targetOverride)
    const keyCode = spec.keyCode ?? legacyKeyCode(spec.key)
    const which = spec.which ?? keyCode
    const modifiers = modifierNames(spec)
    const modifierSpec = (key: string): SyntheticKey => ({ key })
    if (spec.kind) {
        return dispatchKeyLike(win, target, spec.kind, spec, keyCode, which)
    }
    for (const name of modifiers)
        dispatchKeyLike(win, target, "keydown", modifierSpec(name), undefined, undefined)
    // A canceling handler, such as Jira's editor, has taken responsibility for
    // the edit. Otherwise the page ignored it and the native path remains.
    const consumed = dispatchKeyLike(win, target, "keydown", spec, keyCode, which)
    const printable = spec.key.length === 1 &&
        !spec.ctrlKey && !spec.altKey && !spec.metaKey
    if (spec.keypress ?? printable)
        dispatchKeyLike(win, target, "keypress", spec, keyCode, which)
    dispatchKeyLike(win, target, "keyup", spec, keyCode, which)
    for (const name of modifiers.slice().reverse())
        dispatchKeyLike(win, target, "keyup", modifierSpec(name), undefined, undefined)
    return consumed
}

/** Ask pages that only follow the Level 2 `beforeinput` event, such as
 * Slate, to delete the current selection themselves. Synthetic keyboard
 * events never perform the browser's default action, so Slate never sees
 * the Backspace that a real key press would produce. */
export function dispatchSyntheticBeforeInput(
    e: HTMLElement,
    inputType = "deleteContentBackward",
): boolean {
    const InputEventCtor = e.ownerDocument.defaultView?.InputEvent
    if (!InputEventCtor) return false
    const target = syntheticKeyTarget(e)
    const event = new InputEventCtor("beforeinput", {
        inputType,
        bubbles: true,
        cancelable: true,
        composed: true,
    })
    target.dispatchEvent(event)
    return event.defaultPrevented
}

/** Insert text through the accessibility input path used by editors such
 * as Google Docs and Slate: a real DataTransfer on an `insertReplacementText`
 * beforeinput, after focusing the mirror and letting it settle. Adapted
 * from Vim-For-Docs (Apache-2.0). Returns whether the page took the edit
 * or changed the editor DOM. */
export async function dispatchSyntheticInsert(
    e: HTMLElement,
    text: string,
    targetOverride?: HTMLElement,
): Promise<boolean> {
    const win = e.ownerDocument.defaultView
    const InputEventCtor = typeof InputEvent !== "undefined"
        ? InputEvent
        : win?.InputEvent
    if (!InputEventCtor) return false
    const target = syntheticKeyTarget(e, targetOverride)
    const html = e.innerHTML
    const pageDispatcher = pageInputDispatcher(win)
    if (pageDispatcher) {
        try {
            const prevented = pageDispatcher(target, text)
            // Docs applies the insert asynchronously.
            await new Promise<void>(resolve => setTimeout(resolve, 0))
            return prevented || e.innerHTML !== html
        } catch (_) {
            // Fall through to the content-realm construction.
        }
    }
    let event: InputEvent
    try {
        const DataTransferCtor = typeof DataTransfer !== "undefined"
            ? DataTransfer
            : win.DataTransfer
        const dataTransfer = DataTransferCtor ? new DataTransferCtor() : undefined
        dataTransfer?.setData("text/plain", text)
        event = new InputEventCtor("beforeinput", {
            inputType: "insertReplacementText",
            data: text,
            dataTransfer,
            bubbles: true,
            cancelable: true,
            composed: true,
        })
    } catch (_) {
        // Event construction failed before any edit could have happened;
        // callers may fall back to their own insertion path.
        return false
    }
    target.dispatchEvent(event)
    // Docs applies the insert asynchronously.
    await new Promise<void>(resolve => setTimeout(resolve, 0))
    return event.defaultPrevented || e.innerHTML !== html
}

/**
 * The async-commit settle signal: resolve on the editor's first mutation
 * after an edit, or at the settle deadline, whichever comes first.
 *
 * This is the instrument the parked Notion outcomes wanted (D1): a uniform
 * "the page has committed" trigger for a future typeahead queue and caret
 * guard. Its value beyond parity is unmeasurable until Notion resumes, so
 * parity with the fixed-window `innerHTML` polling it replaces is the bar -
 * a faster exit is expected, not claimed.
 *
 * The wait is a signal; the verdict stays a state check. Callers keep their
 * existing `e.innerHTML !== html` (or equivalent) result after this promise
 * settles. That is deliberate: timing changes, verdicts do not.
 *
 * Observation is scoped to the editor: `childList`, `characterData` and
 * `subtree`, plus `attributes` because a descendant attribute change is
 * visible through `innerHTML` exactly as a child or text change is. The
 * host's own attributes are not: `e.innerHTML` never serialises them, so a
 * batch that only decorates the root is ignored. A spurious mutation ends
 * the wait exactly as a spurious `innerHTML` difference ended the polling
 * loop - the same failure mode, with a faster exit.
 *
 * Recorded divergence: a mutation that reverts the DOM fires the signal now,
 * where polling would have kept waiting for a difference that survived. The
 * signal is right that the page's handler ran (which is what D1's queue
 * needs), so this is kept rather than special-cased; waiting for a stable
 * state would reintroduce the fixed window this replaces.
 *
 * `settleMs === 0` never arms an observer: synchronous pages keep their own
 * page-turn checks (see `waitForEdit`). `settleMs` remains the budget from
 * `siteSettleMs`, so the worst case waits exactly as long as before.
 */
export function waitForEditorChange(
    e: HTMLElement,
    html: string,
    settleMs: number,
): Promise<void> {
    return new Promise<void>(resolve => {
        if (settleMs <= 0 || e.innerHTML !== html) {
            resolve()
            return
        }
        const Observer = typeof MutationObserver !== "undefined"
            ? MutationObserver
            : e.ownerDocument.defaultView?.MutationObserver
        let finished = false
        let observer: MutationObserver | null = null
        let timer: ReturnType<typeof setTimeout> | null = null
        const finish = () => {
            if (finished) return
            finished = true
            observer?.disconnect()
            if (timer !== null) clearTimeout(timer)
            resolve()
        }
        if (!Observer) {
            // No observer in this realm: fall back to the timeout guard and
            // let the caller's state check decide, exactly as polling did.
            timer = setTimeout(finish, settleMs)
            return
        }
        observer = new Observer(records => {
            // `e.innerHTML` serialises descendants, not the host's own
            // attributes: a root-only decoration is not a page commit.
            if (records.every(record =>
                record.type === "attributes" && record.target === e)) return
            finish()
        })
        try {
            observer.observe(e, {
                childList: true,
                characterData: true,
                subtree: true,
                attributes: true,
            })
        } catch (_) {
            observer = null
            timer = setTimeout(finish, settleMs)
            return
        }
        timer = setTimeout(finish, settleMs)
    })
}

/**
 * Delete a rich-editor selection that the caller has just applied. Pages
 * such as Jira keep their own selection state, updated from selectionchange,
 * and rebase raw DOM deletions flakily; yield one page turn and give them
 * a Backspace so their own handler can delete through their model, as open
 * lines do with Enter. Falls back to the native command when nobody takes
 * responsibility. Returns whether a deletion happened or was delegated.
 */
export function deleteRichSelection(
    e: HTMLElement,
    native: () => boolean,
    settleMs = 0,
): Promise<boolean> {
    return (async () => {
        const selection = e.ownerDocument.getSelection()
        const range = selection?.rangeCount
            ? selection.getRangeAt(0).cloneRange()
            : null
        const html = e.innerHTML
        const pageTurn = () =>
            new Promise<void>(resolve => setTimeout(resolve, 0))
        // A token editor can consume the deletion key for a selection that
        // covers a whole token and then leave the DOM untouched. Only in
        // that case (the page said it handled the key) wait for a change and
        // fall through to the next channel if none arrives. Unconsumed keys
        // keep the original one-turn path, where the native command works.
        // A page with a settle window (Notion) commits on a later task: the
        // mutation signal resolves the wait as soon as it commits, with the
        // settle budget as the timeout guard.
        const waitForChange = async (): Promise<boolean> => {
            if (e.innerHTML !== html) return true
            if (settleMs > 0) {
                await waitForEditorChange(e, html, settleMs)
            } else {
                // No settle window: the pre-signal probe, unchanged. Five
                // 2 ms checks cover a token editor that commits on a later
                // task without declaring a budget.
                for (let attempt = 0; attempt < 5; attempt++) {
                    await new Promise<void>(resolve => setTimeout(resolve, 2))
                    if (e.innerHTML !== html) return true
                }
            }
            return e.innerHTML !== html
        }
        await pageTurn()
        const consumed = dispatchSyntheticKey(e, "Backspace")
        if (consumed) {
            if (await waitForChange()) return true
        } else {
            await pageTurn()
            if (e.innerHTML !== html) return true
        }
        // Slate and other Level 2 editors ignore synthetic keydown entirely
        // and only follow beforeinput.
        const prevented = dispatchSyntheticBeforeInput(e)
        if (prevented) {
            if (await waitForChange()) return true
        } else {
            await pageTurn()
            if (e.innerHTML !== html) return true
        }
        // Nobody took it: re-apply the range (the page may have reacted to
        // the selection change) and delete natively.
        if (range && selection)
            selection.setBaseAndExtent(
                range.startContainer, range.startOffset,
                range.endContainer, range.endOffset,
            )
        return native()
    })()
}

/** Attach the text a deletion removed to its result: Vim yanks every
 * delete and change, so the caller can store the unnamed register once the
 * page has accepted the edit. The payload is only reported on success. */
export function deletionOutcome(
    text: string,
    linewise: boolean,
    result: unknown,
): Register | false | Promise<Register | false> {
    const settle = (ok: unknown): Register | false =>
        ok ? { text, linewise } : false
    const pending = result as Promise<unknown> | null
    if (pending && typeof (pending as any).then === "function")
        return pending.then(settle)
    return settle(result)
}
