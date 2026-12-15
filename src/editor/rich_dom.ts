/** Page-native rich-editor recipes shared by the rich adapter.
 *
 * These are deliberately DOM/key recipes rather than the generic insert
 * cascade: they preserve soft/paragraph Enter, site open-line hooks, page
 * turns and settle signals. They used to live in `vim/put.ts`; the adapter
 * now owns them so no command module needs the legacy session.
 */
import {
    EditorLine,
    EditorLineCaret,
    blockBoundary,
    caretBlock,
    editorLineAtCaret,
    editorLines,
    firstEditorBlock,
    lastEditorBlock,
    lineContentEnd,
    lineContentStart,
    previousLineBlock,
    unitContentEnd,
} from "../vim/dom/model"
import {
    deleteRichSelection,
    dispatchSyntheticInsert,
    dispatchSyntheticKey,
    waitForEditorChange,
} from "../vim/dom/keys"
import {
    openLineKeyFor,
    openLineNewlineFor,
    siteInsertText,
    siteOpenLine,
    siteSettleMs,
} from "../vim/sites/policies"

/** Insert through the site's write channel when it has one, otherwise the
 * browser's native editing command. A Level 2 editor that refuses the
 * native command gets the accessibility insert path instead. */
function insertText(e: HTMLElement, text: string): boolean | Promise<boolean> {
    const site = siteInsertText(e, text)
    if (site !== null) return site
    if (e.ownerDocument.execCommand("insertText", false, text)) return true
    if (text) return dispatchSyntheticInsert(e, text)
    return false
}

/** Select a unit's whole content, from its first block's start to its
 * last block's content end. */
export function selectUnitContent(e: HTMLElement, unit: HTMLElement) {
    const selection = e.ownerDocument.getSelection()
    const [startNode, startOffset] = blockBoundary(firstEditorBlock(unit), false)
    const [endNode, endOffset] = unitContentEnd(unit)
    selection.setBaseAndExtent(startNode, startOffset, endNode, endOffset)
}

function pageTurn(): Promise<void> {
    return new Promise<void>(resolve => setTimeout(resolve, 0))
}

/** The editor's non-blank line texts, for the "did the page send or clear
 * the editor instead of opening a line?" guard. */
function nonBlankLines(lines: EditorLine[]): string[] {
    return lines.map(line => line.text.trim()).filter(text => text.length > 0)
}

/** Opening a line only ever adds one; losing text means the page did
 * something else, such as sending a chat message. */
function textPreserved(before: EditorLine[], after: EditorLine[]): boolean {
    const expected = nonBlankLines(before)
    if (!expected.length) return true
    const present = nonBlankLines(after)
    return expected.every(text => present.includes(text))
}

/** True when the caret is on the line the operation opened. For O a page
 * that kept the caret on the pushed-down text line counts too: the opened
 * blank line is the one immediately above it. */
function openedLine(caret: EditorLineCaret, before: boolean): boolean {
    if (caret.lines[caret.index]?.blank) return true
    return before && caret.index > 0 && !!caret.lines[caret.index - 1]?.blank
}

/** Wait for the page to render the effect of a synthetic edit. A canceling
 * handler may commit on a later task; a site with a settle window (Notion)
 * resolves on the page's first DOM mutation, with that window as the
 * timeout guard. Other pages keep the original one- or two-page-turn check
 * so plain contenteditables never wait or arm an observer. */
export async function waitForEdit(
    e: HTMLElement,
    html: string,
    cancelled: boolean,
    settleMs: number,
): Promise<boolean> {
    const pageTurn = () => new Promise<void>(resolve => setTimeout(resolve, 0))
    if (cancelled && settleMs > 0) {
        // The settle window is a signal now. The verdict below is still the
        // state check the polling loop ended with.
        await waitForEditorChange(e, html, settleMs)
        return e.innerHTML !== html
    }
    await pageTurn()
    if (cancelled && e.innerHTML === html) await pageTurn()
    return e.innerHTML !== html
}

/** Wait for an async site model to render an edit outcome. A page that
 * accepts a synthetic key can commit later; this observes the rendered
 * result instead of trusting the key acknowledgement alone. */
export async function waitForRenderedEdit(
    settleMs: number,
    rendered: () => boolean,
): Promise<boolean> {
    const deadline = Date.now() + Math.max(800, settleMs * 5)
    while (Date.now() < deadline) {
        if (rendered()) return true
        await new Promise<void>(resolve => setTimeout(resolve, 10))
    }
    return rendered()
}

/** o/O over a rich editor: a page-native key recipe (site hook, boundary
 * placement, page turns, the page's own Enter/Shift+Enter, waitForEdit). */
export function openLineRich(e: HTMLElement, before: boolean): boolean | Promise<boolean> {
    if (!e) return false
    // Sites with their own caret and keys (Docs) open the line themselves.
    const siteOpen = siteOpenLine(e, before)
    if (siteOpen !== null) return siteOpen
    const selection = e.ownerDocument.getSelection()
    if (!selection?.focusNode || !e.contains(selection.focusNode)) return false
    const original = [
        selection.anchorNode,
        selection.anchorOffset,
        selection.focusNode,
        selection.focusOffset,
    ] as const
    const block = caretBlock(e)
    if (!block) return false
    const caret = editorLineAtCaret(e)
    const line = caret?.lines[caret.index] ?? null
    // A paragraph split opens between blocks, so enter at the end of the
    // preceding block and let the page land in the new line. A soft break
    // stays in the current block, so open at the current line's edge.
    const previous = before && openLineNewlineFor(e) === "paragraph" &&
        (!line || line.firstInBlock)
        ? previousLineBlock(e, block)
        : null
    const restore = () => {
        const [anchorNode, anchorOffset, focusNode, focusOffset] = original
        if (anchorNode?.isConnected && focusNode?.isConnected)
            selection.setBaseAndExtent(anchorNode, anchorOffset, focusNode, focusOffset)
    }
    return (async () => {
        // Pages such as Jira keep their own editor caret and update it from
        // selectionchange events, not directly from the DOM selection.
        // Move inside text, yield one page turn, then give them the key.
        // For O/P with a block above, enter at the end of that block: the
        // page's caret then lands in the new line by itself.
        const [boundaryNode, boundaryOffset] = previous
            ? blockBoundary(previous, true)
            : line
                ? before
                    ? line.firstInBlock
                        ? blockBoundary(block, false)
                        : lineContentStart(line)
                    : line.lastInBlock
                        ? blockBoundary(block, true)
                        : lineContentEnd(line)
                : blockBoundary(block, !before)
        selection.setBaseAndExtent(boundaryNode, boundaryOffset, boundaryNode, boundaryOffset)
        await pageTurn()
        if (!selection.focusNode || !e.contains(selection.focusNode)) {
            restore()
            return false
        }
        const at = editorLineAtCaret(e)
        const beforeLines = at?.lines ?? null
        const html = e.innerHTML
        const settleMs = siteSettleMs(e)
        const cancelled = dispatchSyntheticKey(e, openLineKeyFor(e))
        const changed = await waitForEdit(e, html, cancelled, settleMs)
        if ((cancelled || changed) && beforeLines) {
            await waitForRenderedEdit(
                settleMs,
                () => editorLines(e).length > beforeLines.length,
            )
            await pageTurn()
        }
        const afterLines = editorLines(e)
        // A send or a clear removes the editor's text; opening a line
        // only adds one. Never mistake a send for an opened line.
        if (beforeLines && !textPreserved(beforeLines, afterLines)) {
            restore()
            return false
        }
        const after = editorLineAtCaret(e)
        // Outcome check: exactly one new line on the requested side, with
        // the caret on or beside it. This accepts both a paragraph split
        // and a soft line break inserted by the page's own handler.
        if ((cancelled || changed) && beforeLines && after &&
            afterLines.length === beforeLines.length + 1 &&
            openedLine(after, before)) {
            const caretLine = after.lines[after.index]
            const previousLine = after.index > 0
                ? after.lines[after.index - 1]
                : null
            // Move up only when the caret is still on the pushed-down text
            // (or on the original block, e.g. O from an empty block), not
            // when it is already on the new blank line. When the line above
            // is also an empty paragraph both blocks are blank, so identity
            // of the caret block distinguishes the new line from the old one.
            if (before && previousLine?.blank &&
                (!caretLine.blank || caretLine.block === block)) {
                const [node, offset] = lineContentStart(previousLine)
                selection.setBaseAndExtent(node, offset, node, offset)
                await pageTurn()
            }
            return true
        }
        // The page reacted in a shape the line model does not recognise
        // (asynchronous or key-only editor): trust the reaction, but only
        // after the text-preservation guard above.
        if (cancelled || changed) return true

        // The page ignored the key: use the browser's own paragraph split
        // at the boundary the caret was moved to. Plain contenteditables
        // ignore synthetic keys, so this is their only editing channel.
        if (block.parentNode !== e) {
            restore()
            return false
        }
        // A line that is only part of a block is a soft line: splitting
        // the block would move text across the block boundary, so insert
        // the line break itself at the boundary.
        if (line && !line.wholeBlock) {
            if (!e.ownerDocument.execCommand("insertLineBreak")) {
                restore()
                return false
            }
            return true
        }
        const oldNext = block.nextElementSibling
        const blockCount = e.children.length
        const offset = before ? 0 : block.childNodes.length
        selection.setBaseAndExtent(block, offset, block, offset)
        const beforeInsert = e.innerHTML
        const commanded = e.ownerDocument.execCommand("insertParagraph")
        // A framework such as Slate applies the paragraph through its own
        // model, often reports false, and renders it on a later task:
        // wait a few page turns for the split to appear before deciding.
        for (let attempt = 0; attempt < 10 && e.innerHTML === beforeInsert; attempt++)
            await pageTurn()
        if (!commanded && e.innerHTML === beforeInsert) {
            restore()
            return false
        }
        const inserted = before ? block : block.nextElementSibling
        if (!inserted || inserted.parentNode !== e ||
            e.children.length !== blockCount + 1 || block.nextElementSibling === oldNext) {
            e.ownerDocument.execCommand("undo")
            restore()
            return false
        }
        selection.setBaseAndExtent(inserted, 0, inserted, 0)
        return true
    })()
}

export async function putRichLinewise(e: HTMLElement, text: string, before: boolean): Promise<boolean> {
    const lines = text.replace(/\n$/, "").split("\n")
    if (!await openLineRich(e, before)) return false
    for (let i = 0; i < lines.length; i++) {
        if (i > 0 && !await openLineRich(e, false)) return false
        if (lines[i] && !await insertText(e, lines[i])) return false
    }
    return true
}

