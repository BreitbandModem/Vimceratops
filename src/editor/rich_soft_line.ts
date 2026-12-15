/** Soft-line insert policy for the rich adapter.
 *
 * A soft line break (Shift+Enter) only approximates a Vim line. In soft
 * open-line mode, an empty soft line is therefore provisional: pressing
 * Enter commits it to a real paragraph or list-item boundary instead of
 * leaving the hard break behind as a blank line. Paragraph-mode editors are
 * untouched; their `o`/`O` already split blocks.
 */

import {
    EditorLine,
    blockIsEmpty,
    blockLines,
    caretBlock,
    lineBreakBounds,
    lineCaretAt,
    lineContentStart,
    previousLineBlock,
} from "../vim/dom/model"
import {
    deleteRichSelection,
    dispatchSyntheticKey,
} from "../vim/dom/keys"
import { openLineNewlineFor, siteLineBlocks, siteSettleMs } from "../vim/sites/policies"
import { waitForEdit, waitForRenderedEdit } from "./rich_dom"

function pageTurn(): Promise<void> {
    return new Promise<void>(resolve => setTimeout(resolve, 0))
}

/** An empty soft line at the caret, or the line just below one, that Enter
 * should turn into a block boundary. */
interface SoftLineTarget {
    lines: EditorLine[]
    /** The caret's line: the blank line itself, or the line below it. */
    index: number
    /** True when the caret is on the pushed-down line below the blank one. */
    after: boolean
}

/** The empty line Enter should promote to a block boundary, if any. A blank
 * line inside a block is a soft line: a paragraph or list item of its own is
 * `wholeBlock` and keeps ordinary Enter. */
function softLineAtCaret(e: HTMLElement): SoftLineTarget | null {
    const selection = e.ownerDocument.getSelection()
    if (!selection?.isCollapsed) return null
    const at = lineCaretAt(e)
    if (!at) return null
    const line = at.lines[at.index]
    if (!line) return null
    if (line.blank && !line.wholeBlock)
        return { lines: at.lines, index: at.index, after: false }
    // Soft O leaves the caret on the pushed-down line, just below the blank
    // line it opened.
    const previous = at.lines[at.index - 1]
    if (previous && at.offset === line.start &&
        previous.blank && !previous.wholeBlock)
        return { lines: at.lines, index: at.index, after: true }
    return null
}

/** True when Enter at the caret should commit the empty soft line to a block
 * boundary. Only soft open-line mode treats a soft line as provisional. */
export function canPromoteSoftLine(e: HTMLElement): boolean {
    if (!e) return false
    if (openLineNewlineFor(e) !== "soft") return false
    return softLineAtCaret(e) !== null
}

/** True when a range only covers the break and whitespace the promotion is
 * allowed to remove. */
function blankBreakRange(range: Range): boolean {
    return !/[^\s\u200b\u2060]/.test(range.toString())
}

/** Split the block at the caret with the page's own Enter. Pages that ignore
 * synthetic keys get the browser's paragraph command, as openLine does. */
async function splitBlockAtCaret(e: HTMLElement, settleMs: number): Promise<boolean> {
    const html = e.innerHTML
    const cancelled = dispatchSyntheticKey(e, { key: "Enter" })
    if (await waitForEdit(e, html, cancelled, settleMs)) return true
    // The page canceled the key: it owns the result even if it renders
    // later. Give an async model time to commit the split before entering
    // insert mode.
    if (cancelled) {
        await waitForRenderedEdit(settleMs, () => e.innerHTML !== html)
        return true
    }
    // A framework such as Slate renders the split on a later task.
    for (let attempt = 0; attempt < 10 && e.innerHTML === html; attempt++)
        await pageTurn()
    if (e.innerHTML !== html) return true
    return e.ownerDocument.execCommand("insertParagraph")
}

/** After O's blank line becomes a block boundary, the page usually leaves
 * the caret on the pushed-down text. Move it into the empty block above,
 * where the opened line belongs. A multi-root page such as Notion puts the
 * new block beside the old leaf, outside the target element, so use its
 * whole line list when the policy has one. */
function caretToBlockAbove(e: HTMLElement): boolean {
    const selection = e.ownerDocument.getSelection()
    const focus = selection?.focusNode
    if (!selection || !focus) return false
    const moved = (leaf: HTMLElement): boolean => {
        if (!blockIsEmpty(leaf)) return false
        const line = blockLines(leaf)[0]
        if (!line) return false
        const [node, offset] = lineContentStart(line)
        selection.setBaseAndExtent(node, offset, node, offset)
        return true
    }
    const leaves = siteLineBlocks(e)
    if (leaves) {
        const index = leaves.findIndex(leaf =>
            leaf === focus || leaf.contains(focus))
        return index > 0 ? moved(leaves[index - 1]) : false
    }
    const block = caretBlock(e)
    if (!block) return false
    const previous = previousLineBlock(e, block)
    return previous ? moved(previous) : false
}

/** Turn the empty soft line at the caret into a block boundary: remove the
 * soft break, then let the page's Enter split the block there. This is what
 * makes soft `o`/`O` usable inside lists, where Enter would otherwise leave
 * the hard break behind as an empty line. */
export async function promoteSoftLine(e: HTMLElement): Promise<boolean> {
    if (!e) return false
    if (openLineNewlineFor(e) !== "soft") return false
    const target = softLineAtCaret(e)
    if (!target) return false
    const line = target.lines[target.index]
    if (!line) return false
    const selection = e.ownerDocument.getSelection()
    if (!selection) return false

    const previous = target.lines[target.index - 1]
    const bounds = target.after
        ? (previous ? lineBreakBounds(previous, "after") : null)
        : lineBreakBounds(line, line.lastInBlock ? "before" : "after")
    if (!bounds) return false

    const range = e.ownerDocument.createRange()
    range.setStart(bounds[0][0], bounds[0][1])
    range.setEnd(bounds[1][0], bounds[1][1])
    // Never remove text: the promotion only owns a blank line's break.
    if (!blankBreakRange(range)) return false
    const settleMs = siteSettleMs(e)
    const html = e.innerHTML
    selection.removeAllRanges()
    selection.addRange(range)
    let deleted = await deleteRichSelection(e,
        () => e.ownerDocument.execCommand("delete"), settleMs)
    if (e.innerHTML === html) {
        // The page ignored the selected range (Notion keeps its own model):
        // a native Backspace at the line start joins the lines. A collapsed
        // delete is the last channel that mutates the DOM directly.
        const [node, offset] = bounds[1]
        selection.setBaseAndExtent(node, offset, node, offset)
        if (dispatchSyntheticKey(e, "Backspace"))
            deleted = await waitForEdit(e, html, true, settleMs)
        if (e.innerHTML === html) {
            const before = e.innerHTML
            e.ownerDocument.execCommand("delete")
            deleted = deleted || e.innerHTML !== before
        }
        if (e.innerHTML === html) return false
    }
    await pageTurn()
    const split = await splitBlockAtCaret(e, settleMs)
    // The opened line is above the pushed-down text when O left the caret on
    // that text, or when the blank soft line is the block's leading line.
    const above = target.after || line.firstInBlock
    if (split && above) {
        await pageTurn()
        caretToBlockAbove(e)
    }
    return split
}
