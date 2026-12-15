/**
 * Block model for rich-text editing: every command that needs "where am I in
 * text terms" works on the raw text of the caret's block, built by one
 * TreeWalker pass - O(block), with no whole-document selection renders.
 * Raw means: whitespace is not collapsed, hard breaks are newlines, a
 * trailing <br> and editor placeholder text are invisible, like their
 * rendering.
 */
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
} from "../text"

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
    // A marked inline leaf (Notion) is already the block; its descendants are
    // inline marks, never nested Vim lines.
    if (e.matches?.('[data-content-editable-leaf="true"]')) return [e]
    // A page-level editing root around marked leaves can also contain
    // wrapper divs and empty inline siblings. Those siblings are layout
    // chrome, not Vim lines: use the marked leaves as the block list.
    const marked = Array.from(
        e.querySelectorAll<HTMLElement>('[data-content-editable-leaf="true"]'),
    ).filter(leaf => leaf !== e && !nonEditableHost(leaf))
    if (marked.length) {
        const leaves = marked.filter(leaf =>
            !marked.some(other => other !== leaf && leaf.contains(other)))
        if (leaves.length) return leaves
    }
    const candidates = Array.from(e.querySelectorAll<HTMLElement>(blockSelector))
        .filter(block => !nonEditableHost(block))
    const blocks = candidates.filter(block =>
        !candidates.some(other => other !== block && block.contains(other)))
    return blocks.length ? blocks : [e]
}

/** The nearest ancestor that holds more than one block unit. On a real
 * Notion page each block wrapper sits inside virtualisation divs of its own;
 * the shared document container is several ancestors higher, not the block's
 * immediate parent. */
export function multiBlockContainer(
    element: HTMLElement | null | undefined,
    options: { editable?: boolean } = {},
): HTMLElement | null {
    if (!element) return null
    const doc = element.ownerDocument
    let node: HTMLElement | null = element
    while (node && node !== doc.body && node !== doc.documentElement) {
        const editable = node.isContentEditable ||
            node.getAttribute?.("contenteditable") === "true" ||
            !!node.closest?.('[contenteditable="true"]')
        if (
            (!options.editable || editable) &&
            node.getAttribute?.("contenteditable") !== "false" &&
            node.querySelectorAll("[data-block-id]").length > 1
        )
            return node
        node = node.parentElement
    }
    return null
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
        const scope = multiBlockContainer(
            block?.parentElement, { editable: true })
        if (scope && scope !== editable) return scope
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

/** DOM position for the end of a range: at a text boundary it stays on the
 * preceding text node's end, so a selection ending between inline marks does
 * not include the next mark's leading whitespace (Firefox turns that into a
 * non-breaking space). */
export function blockPointToDomBefore(
    block: HTMLElement,
    offset: number,
): [Node, number] {
    const { segments } = buildBlockText(block)
    if (offset <= 0) return blockPointToDom(block, 0)
    for (let index = 0; index < segments.length; index++) {
        const segment = segments[index]
        if (segment.isBreak) continue
        const end = segment.start + segment.length
        if (offset < end)
            return [segment.node, segment.offset + offset - segment.start]
        if (offset === end)
            return [segment.node, segment.offset + segment.length]
    }
    return blockPointToDom(block, offset)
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
