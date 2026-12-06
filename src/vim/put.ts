/** Open-line and put/paste commands for the opt-in Vim editor layer.
 * `putOverUnits` and `selectUnitContent` are shared with visual mode.
 * Re-exported by `editor.ts`. */

import { applyToElem, isTextInput, isTextArea, isHTMLElement } from "../editor_utils"
import { inputCaret } from "./caret"
import {
    blockBoundary,
    blockIsEmpty,
    caretBlock,
    deleteRichSelection,
    dispatchSyntheticKey,
    firstEditorBlock,
    lastEditorBlock,
    lineUnit,
    previousLineBlock,
    unitContentEnd,
    unitIsEmpty,
} from "./dom"
import { siteInsertText, siteOpenLine } from "./sites"

/** Insert through the site's write channel when it has one, otherwise the
 * browser's native editing command. */
function insertText(e: HTMLElement, text: string): boolean | Promise<boolean> {
    const site = siteInsertText(e, text)
    return site !== null ? site : e.ownerDocument.execCommand("insertText", false, text)
}

/** Replace whole line units with linewise register text: delete the
 * units page-first, then paste the register lines where they stood -
 * below the preceding unit, or above the following one. With neither
 * to anchor on - the only line, the whole editor selected, or a page
 * that re-rendered the surroundings - the first unit itself becomes
 * the register's first line and the rest each open a line below it,
 * so the register is never dropped after the deletion. */
export async function putOverUnits(
    e: HTMLElement,
    text: string,
    firstUnit: HTMLElement,
    lastUnit: HTMLElement,
): Promise<boolean> {
    const previous = firstUnit.previousElementSibling as HTMLElement | null
    const next = lastUnit.nextElementSibling as HTMLElement | null
    if (previous || next) {
        const range = e.ownerDocument.createRange()
        if (previous) {
            // Text-level endpoints: element-level ones make Firefox strip
            // neighboring whitespace. Element end only after trailing hard
            // breaks and editor placeholders, so they go with the unit.
            const [startNode, startOffset] = blockBoundary(lastEditorBlock(previous), true)
            const [endNode, endOffset] = unitContentEnd(lastUnit)
            range.setStart(startNode, startOffset)
            range.setEnd(endNode, endOffset)
        } else {
            const [startNode, startOffset] = blockBoundary(firstEditorBlock(firstUnit), false)
            const [endNode, endOffset] = blockBoundary(firstEditorBlock(next), false)
            range.setStart(startNode, startOffset)
            range.setEnd(endNode, endOffset)
        }
        const selection = e.ownerDocument.getSelection()
        selection.removeAllRanges()
        selection.addRange(range)
        const deleted = await deleteRichSelection(e,
            () => e.ownerDocument.execCommand("delete"))
        if (!deleted) return false
        // The page may have re-rendered the surroundings: only trust units
        // that survived.
        if (previous?.isConnected) return putRichLinewise(e, text, false)
        if (next?.isConnected) return putRichLinewise(e, text, true)
    } else if (firstUnit !== lastUnit) {
        // No sibling either side: deleting straight across the units
        // would take the last block with them. Clear the units after
        // the first instead, so the first survives to be pasted into.
        const range = e.ownerDocument.createRange()
        const [startNode, startOffset] = blockBoundary(lastEditorBlock(firstUnit), true)
        const [endNode, endOffset] = unitContentEnd(lastUnit)
        range.setStart(startNode, startOffset)
        range.setEnd(endNode, endOffset)
        const selection = e.ownerDocument.getSelection()
        selection.removeAllRanges()
        selection.addRange(range)
        if (!await deleteRichSelection(e,
            () => e.ownerDocument.execCommand("delete"))) return false
    }
    // The register's lines go into the first unit: its content becomes
    // the first line, each further one a newly opened line below it. A
    // page that re-rendered even the first unit away still gets the
    // text at the caret the deletion left behind.
    const lines = text.replace(/\n$/, "").split("\n")
    if (firstUnit.isConnected) selectUnitContent(e, firstUnit)
    for (let i = 0; i < lines.length; i++) {
        if (i === 0) {
            if (lines[i]) {
                if (!await insertText(e, lines[i])) return false
            } else if (!e.ownerDocument.execCommand("delete")) return false
        } else {
            if (!await openLine(e, false)) return false
            if (lines[i] && !await insertText(e, lines[i])) return false
        }
    }
    return true
}

/** Select a unit's whole content, from its first block's start to its
 * last block's content end. */
export function selectUnitContent(e: HTMLElement, unit: HTMLElement) {
    const selection = e.ownerDocument.getSelection()
    const [startNode, startOffset] = blockBoundary(firstEditorBlock(unit), false)
    const [endNode, endOffset] = unitContentEnd(unit)
    selection.setBaseAndExtent(startNode, startOffset, endNode, endOffset)
}

function openLine(e: HTMLElement, before: boolean): boolean | Promise<boolean> {
    if (!e) return false
    if (e.isContentEditable) {
        // Key-only pages open the line at their own caret: Home/End then
        // Enter. The DOM split cannot see their internal caret reliably.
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
        const previous = before ? previousLineBlock(e, block) : null
        return (async () => {
            // Pages such as Jira keep their own editor caret and update it from
            // selectionchange events, not directly from the DOM selection.
            // Move inside text, yield one page turn, then give them the key.
            // For O/P with a line above, enter at the end of that line: the
            // page's caret then lands in the new line by itself.
            const target = previous || block
            const [boundaryNode, boundaryOffset] =
                blockBoundary(target, previous ? true : !before)
            selection.setBaseAndExtent(boundaryNode, boundaryOffset, boundaryNode, boundaryOffset)
            await new Promise<void>(resolve => setTimeout(resolve, 0))
            if (!selection.focusNode || !e.contains(selection.focusNode)) {
                selection.setBaseAndExtent(...original)
                return false
            }
            const oldBlock = block.previousElementSibling
            const oldUnit = lineUnit(block).previousElementSibling
            const html = e.innerHTML
            const cancelled = dispatchSyntheticKey(e, "Enter")
            if (!cancelled) await new Promise<void>(resolve => setTimeout(resolve, 0))
            if (cancelled || e.innerHTML !== html) {
                if (before && !previous) {
                    // No line above to split: the page split at the caret
                    // instead, pushing the text down into a new block and
                    // leaving the caret with it, as ProseMirror does. The
                    // opened line is the empty block or unit directly above
                    // the caret's: move into it. Dispatching ArrowUp moved
                    // nothing, because no editor acts on an arrow key that
                    // the browser itself did not move the caret for.
                    await new Promise<void>(resolve => setTimeout(resolve, 0))
                    const focus = caretBlock(e)
                    const settled = focus ? blockIsEmpty(focus) : false
                    let opened: HTMLElement | null = null
                    if (!settled && focus) {
                        for (const candidate of [
                            focus.previousElementSibling,
                            lineUnit(focus).previousElementSibling,
                        ]) {
                            if (isHTMLElement(candidate) &&
                                candidate !== oldBlock && candidate !== oldUnit &&
                                unitIsEmpty(candidate)) {
                                opened = candidate
                                break
                            }
                        }
                    }
                    if (!settled && !opened) {
                        // The page's split has a shape we do not recognize.
                        // Restore the selection and decline rather than
                        // paste into the middle of a line. Any line the page
                        // opened is its own Enter result.
                        selection.setBaseAndExtent(...original)
                        return false
                    }
                    if (opened) {
                        const [node, offset] =
                            blockBoundary(firstEditorBlock(opened), false)
                        selection.setBaseAndExtent(node, offset, node, offset)
                        // Let the page read the new selection before a
                        // caller inserts the pasted text.
                        await new Promise<void>(resolve => setTimeout(resolve, 0))
                    }
                }
                return true
            }
            // Splitting a nested block would flatten lists or tables. Leave
            // those to editor-aware pages and decline here if ignored.
            if (block.parentNode !== e) {
                selection.setBaseAndExtent(...original)
                return false
            }
            const oldNext = block.nextElementSibling
            const blockCount = e.children.length
            const offset = before ? 0 : block.childNodes.length
            selection.setBaseAndExtent(block, offset, block, offset)
            if (!e.ownerDocument.execCommand("insertParagraph")) return false
            const inserted = before ? block : block.nextElementSibling
            if (!inserted || inserted.parentNode !== e ||
                e.children.length !== blockCount + 1 || block.nextElementSibling === oldNext) {
                e.ownerDocument.execCommand("undo")
                return false
            }
            selection.setBaseAndExtent(inserted, 0, inserted, 0)
            return true
        })()
    }
    return applyToElem(e, input => {
        if (!isTextArea(input) || input.selectionStart === null) return false
        const caret = inputCaret(input)
        const lineStart = input.value.lastIndexOf("\n", caret - 1) + 1
        const newline = input.value.indexOf("\n", caret)
        const position = before ? lineStart : newline < 0 ? input.value.length : newline
        input.setSelectionRange(position, position)
        if (!input.ownerDocument.execCommand("insertText", false, "\n")) return false
        input.setSelectionRange(position + (before ? 0 : 1), position + (before ? 0 : 1))
        return true
    })
}

/** Open a new logical line below the current line and enter insert mode. */
export const open_below = (e: HTMLElement) => openLine(e, false)

/** Open a new logical line above the current line and enter insert mode. */
export const open_above = (e: HTMLElement) => openLine(e, true)

async function putRichLinewise(e: HTMLElement, text: string, before: boolean): Promise<boolean> {
    const lines = text.replace(/\n$/, "").split("\n")
    if (!await openLine(e, before)) return false
    for (let i = 0; i < lines.length; i++) {
        if (i > 0 && !await openLine(e, false)) return false
        if (lines[i] && !await insertText(e, lines[i])) return false
    }
    return true
}

function put(e: HTMLElement, text?: string, linewise = false, before = false): boolean | Promise<boolean> {
    if (!e || text === undefined) return false
    if (e.isContentEditable) {
        if (linewise) return putRichLinewise(e, text, before)
        const selection = e.ownerDocument.getSelection()
        if (!selection?.focusNode || !e.contains(selection.focusNode)) return false
        selection.collapse(selection.focusNode, selection.focusOffset)
        if (!before) {
            const node = selection.anchorNode
            const offset = selection.anchorOffset
            selection.modify("move", "forward", "character")
            if (!selection.anchorNode || !e.contains(selection.anchorNode))
                selection.setBaseAndExtent(node, offset, node, offset)
        }
        return insertText(e, text)
    }
    return applyToElem(e, input => {
        if (!isTextInput(input)) return false
        if (input.selectionStart === null || input.selectionEnd === null) return false
        const caret = inputCaret(input)
        let position = caret
        let insertion = text
        if (linewise) {
            const lineStart = input.value.lastIndexOf("\n", caret - 1) + 1
            const newline = input.value.indexOf("\n", caret)
            position = before ? lineStart : newline < 0 ? input.value.length : newline + 1
            if (!before && newline < 0) insertion = "\n" + text.replace(/\n$/, "")
        } else if (!before) {
            const newline = input.value.indexOf("\n", caret)
            position = Math.min(caret + 1, newline < 0 ? input.value.length : newline)
        }
        input.setSelectionRange(position, position)
        return input.ownerDocument.execCommand("insertText", false, insertion)
    })
}

/** Paste the unnamed register after the caret or below its line. */
export const put_after = (e: HTMLElement, text?: string, linewise?: boolean) =>
    put(e, text, linewise, false)

/** Paste the unnamed register before the caret or above its line. */
export const put_before = (e: HTMLElement, text?: string, linewise?: boolean) =>
    put(e, text, linewise, true)
