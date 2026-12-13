/** Open-line and put/paste commands for the opt-in Vim editor layer.
 * `putOverUnits` and `selectUnitContent` are shared with visual mode.
 * Re-exported by `editor.ts`. */

import { isTextInput, isTextArea } from "../editor_utils"
import { CommandContext, Outcome } from "./command"
import { Snapshot } from "./surface/contract"
import { sessionFor } from "./editor_session"
import { keyOnlyInput } from "./native_lane"
import { inputCaret } from "./caret"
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
} from "./dom/model"
import {
    deleteRichSelection,
    dispatchSyntheticInsert,
    dispatchSyntheticKey,
    waitForEditorChange,
} from "./dom/keys"
import { openLineKeyFor, openLineNewlineFor, siteInsertText, siteOpenLine, siteSettleMs } from "./sites/policies"

/** An insertion at an offset, plus where the caret lands after it. */
export interface InsertPlan {
    from: number
    text: string
    caret: number
}

/** `o`/`O` over a snapshot: insert a newline at the current line's start
 * (before) or its end (after), with the caret on the new blank line. */
export function openLinePlan(snap: Snapshot, before: boolean): InsertPlan {
    const value = snap.text()
    const caret = snap.selection.head
    const lineStart = value.lastIndexOf("\n", caret - 1) + 1
    const newline = value.indexOf("\n", caret)
    const position = before ? lineStart : newline < 0 ? value.length : newline
    return {
        from: position,
        text: "\n",
        caret: position + (before ? 0 : 1),
    }
}

/** `p`/`P` over a snapshot. Charwise inserts at the caret, leaving the
 * caret after the text. Linewise inserts below or above the caret's line,
 * with the caret after the pasted line; after the last line the newline is
 * part of the insertion. */
export function putPlan(
    snap: Snapshot,
    text: string,
    linewise: boolean,
    before: boolean,
): InsertPlan {
    const value = snap.text()
    const caret = snap.selection.head
    if (!linewise) {
        return { from: caret, text, caret: caret + text.length }
    }
    const lineStart = value.lastIndexOf("\n", caret - 1) + 1
    const newline = value.indexOf("\n", caret)
    const position = before ? lineStart : newline < 0 ? value.length : newline + 1
    let insertion = text
    if (!before && newline < 0) insertion = "\n" + text.replace(/\n$/, "")
    return {
        from: position,
        text: insertion,
        caret: position + insertion.length,
    }
}

/** Insert through the site's write channel when it has one, otherwise the
 * browser's native editing command. A Level 2 editor that refuses the
 * native command gets the accessibility insert path instead. */
function insertText(e: HTMLElement, text: string): boolean | Promise<boolean> {
    const site = siteInsertText(e, text)
    if (site !== null) return site
    if (e.ownerDocument.execCommand("insertText", false, text)) return true
    if (sessionFor(e).kind === "dom" && text) return dispatchSyntheticInsert(e, text)
    return false
}

/** Replace whole line units with linewise register text: delete the
 * units page-first, then paste the register lines where they stood -
 * below the preceding unit, or above the following one. With neither
 * to anchor on - the only line, the whole editor selected, or a page
 * that re-rendered the surroundings - the first unit itself becomes
 * the register's first line and the rest each open a line below it,
 * so the register is never dropped after the deletion.
 *
 * Recorded deferral (§5.1): a unit recipe built on openLine's native key
 * channel, shared with visual mode's linewise put. Not the generic insert
 * cascade. */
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
            if (!await openLineRich(e, false)) return false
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

/** o/O. A recorded deferral (EDITING_SURFACE_TARGET §5.1): this is a
 * page-native key recipe (site hook, boundary placement, page turns, the
 * page's own Enter/Shift+Enter, waitForEdit), not a selection-then-edit
 * cascade. `apply({text: "\\n"})` would be a different channel and would
 * break Notion/list semantics. Left byte-identical on purpose. */
export function openLineRich(e: HTMLElement, before: boolean): boolean | Promise<boolean> {
    if (!e) return false
    if (sessionFor(e).kind === "dom") {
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
                if (before && after.index > 0 && after.lines[after.index - 1].blank) {
                    // The page left the caret with the pushed-down text; the
                    // opened line is immediately above it. Both lines are
                    // blank when the block itself was empty, so this also
                    // moves O's caret off the line below.
                    const [node, offset] = lineContentStart(after.lines[after.index - 1])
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
    const native = keyOnlyInput(e, input => {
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
    if (native.handled) return native.value
    const surface = sessionFor(e).surface
    if (!surface) return false
    // An input has no logical lines to open.
    if (!isTextArea(e)) return false
    const plan = openLinePlan(surface.snapshot(), before)
    const result = surface.apply({
        from: plan.from,
        to: plan.from,
        text: plan.text,
        select: { anchor: plan.caret },
        label: before ? "O" : "o",
    })
    return result.applied
}

/** o: open a line below through the editor adapter. */
export async function open_below(ctx: CommandContext): Promise<Outcome> {
    const adapter = ctx.adapter
    if (!adapter) return { ok: false }
    const result = await adapter.openLine("below")
    return result.ok ? { mode: "insert" } : { ok: false }
}

/** O: open a line above through the editor adapter. */
export async function open_above(ctx: CommandContext): Promise<Outcome> {
    const adapter = ctx.adapter
    if (!adapter) return { ok: false }
    const result = await adapter.openLine("above")
    return result.ok ? { mode: "insert" } : { ok: false }
}

/** p: put the unnamed register through the editor adapter. */
export async function put_after(ctx: CommandContext): Promise<Outcome> {
    const adapter = ctx.adapter
    const register = ctx.state.register
    if (!adapter || !register) return { ok: false }
    const result = await adapter.put(register.text, register.linewise, true)
    return { ok: result.ok }
}

/** P: put the unnamed register above the caret/line. */
export async function put_before(ctx: CommandContext): Promise<Outcome> {
    const adapter = ctx.adapter
    const register = ctx.state.register
    if (!adapter || !register) return { ok: false }
    const result = await adapter.put(register.text, register.linewise, false)
    return { ok: result.ok }
}

/** Open a new logical line below the current line and enter insert mode. */
export const openBelowElement = (e: HTMLElement) => openLineRich(e, false)

/** Open a new logical line above the current line and enter insert mode. */
export const openAboveElement = (e: HTMLElement) => openLineRich(e, true)

/** Linewise put over a rich editor: delete the units page-first, then paste
 * each register line through openLine + insertText. A recorded deferral
 * (§5.1): the open-line channel above is a page-native key recipe, so this is
 * a unit recipe rather than the generic apply cascade. */
export async function putRichLinewise(e: HTMLElement, text: string, before: boolean): Promise<boolean> {
    const lines = text.replace(/\n$/, "").split("\n")
    if (!await openLineRich(e, before)) return false
    for (let i = 0; i < lines.length; i++) {
        if (i > 0 && !await openLineRich(e, false)) return false
        if (lines[i] && !await insertText(e, lines[i])) return false
    }
    return true
}

/** Paste a register at the caret. `before` only selects the side for a
 * linewise register: a browser caret is a thin insertion point between
 * characters, not Vim's block caret on one, so charwise `p` and `P` both
 * insert where the caret is instead of `p` landing one character right. */
function put(e: HTMLElement, text?: string, linewise = false, before = false): boolean | Promise<boolean> {
    if (!e || text === undefined) return false
    if (sessionFor(e).kind === "dom") {
        // Linewise put is a page-native key recipe (openLine's Enter/soft
        // break per line), not the selection-then-insert cascade. Recorded
        // deferral (EDITING_SURFACE_TARGET §5.1); stays module-side.
        if (linewise) return putRichLinewise(e, text, before)
        const surface = sessionFor(e).surface
        if (!surface) {
            // A contenteditable whose block model cannot read the caret keeps
            // the pre-surface channel: collapse at the focus and insert.
            const selection = e.ownerDocument.getSelection()
            if (!selection?.focusNode || !e.contains(selection.focusNode)) return false
            selection.collapse(selection.focusNode, selection.focusOffset)
            return insertText(e, text)
        }
        // Charwise p/P is the insert cascade: p and P both insert at the
        // caret (a browser caret is an insertion point, not Vim's block
        // caret), with the caret after the pasted text.
        const caret = surface.snapshot().selection.head
        const result = surface.apply({
            from: caret,
            to: caret,
            text,
            select: { anchor: caret + text.length },
            label: "p",
        })
        if (!result.applied) return false
        return result.settled ? result.settled.then(() => true) : true
    }
    const native = keyOnlyInput(e, input => {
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
        }
        input.setSelectionRange(position, position)
        return input.ownerDocument.execCommand("insertText", false, insertion)
    })
    if (native.handled) return native.value
    const surface = sessionFor(e).surface
    if (!surface) return false
    const plan = putPlan(surface.snapshot(), text, linewise, before)
    const result = surface.apply({
        from: plan.from,
        to: plan.from,
        text: plan.text,
        select: { anchor: plan.caret },
        label: linewise ? (before ? "P" : "p") : "p",
    })
    return result.applied
}

/** Paste the unnamed register at the caret, or below its line when
 * linewise. */
export const putAfterElement = (e: HTMLElement, text?: string, linewise?: boolean) =>
    put(e, text, linewise, false)

/** Paste the unnamed register at the caret, or above its line when
 * linewise. */
export const putBeforeElement = (e: HTMLElement, text?: string, linewise?: boolean) =>
    put(e, text, linewise, true)
