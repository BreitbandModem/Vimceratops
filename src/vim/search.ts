/** Search helpers for the editor POC: literal /, ?, n, N, * and #.
 * Re-exported by `editor.ts`, which keeps the `text.*` command surface
 * unchanged. */

import { applyToElem, isTextInput } from "../editor_utils"
import { Snapshot } from "./surface/contract"
import { surfaceFor } from "./surface/resolver"
import { searchWrapIndex, wordTextBounds } from "./text"
import { siteKeyOnly } from "./sites"
import {
    blockCaret,
    editorText,
    globalOffset,
    globalPointToDom,
} from "./dom"
import { revealSelection } from "./reveal"

/** The last editor search per editor, for n and N. */
const lastSearch = new WeakMap<HTMLElement, { query: string, backward: boolean }>()

/** The DOM selection a search applied, and the one it replaced, so an editor
 * that re-applies its own selection can be caught. */
interface SelectionSnapshot {
    anchorNode: Node
    anchorOffset: number
    focusNode: Node
    focusOffset: number
}

/** How long a prompted match is re-asserted. ProseMirror re-applies its state
 * selection from focus handlers on the next task or frame; this covers that
 * without holding the selection long enough to fight the user. */
const PIN_MS = 250

/** The stop function of the prompt search currently guarding its match. */
let cancelPin: (() => void) | null = null

function selectionSnapshot(e: HTMLElement): SelectionSnapshot | null {
    const selection = e.ownerDocument.getSelection()
    if (!selection?.anchorNode || !selection.focusNode) return null
    if (!e.contains(selection.anchorNode) || !e.contains(selection.focusNode))
        return null
    return {
        anchorNode: selection.anchorNode,
        anchorOffset: selection.anchorOffset,
        focusNode: selection.focusNode,
        focusOffset: selection.focusOffset,
    }
}

function sameSelection(
    selection: Selection,
    snapshot: SelectionSnapshot,
): boolean {
    return selection.anchorNode === snapshot.anchorNode &&
        selection.anchorOffset === snapshot.anchorOffset &&
        selection.focusNode === snapshot.focusNode &&
        selection.focusOffset === snapshot.focusOffset
}

/** Re-assert a prompted match after the editor's page has had a chance to
 * restore its own selection.
 *
 * Jira's ProseMirror view retries focus() after the prompt steals focus. Its
 * focus() also synchronises the view's state selection back to the DOM, which
 * undoes the match a task after the search briefly showed it. Blocking focus()
 * (the commandline guard) does not stop that DOM write. Re-apply the match
 * while the page settles, but only when the selection is exactly the one the
 * page put back: a real key or click stands, and any new search cancels the
 * guard. */
function pinPromptMatch(
    e: HTMLElement,
    applied: SelectionSnapshot | null,
    previous: SelectionSnapshot | null,
): void {
    cancelPin?.()
    if (!e.isContentEditable || !applied) return
    const doc = e.ownerDocument
    const win = doc.defaultView
    if (!win) return
    let alive = true
    let timer: ReturnType<typeof setTimeout> | undefined
    const stop = () => {
        if (!alive) return
        alive = false
        doc.removeEventListener("selectionchange", check, true)
        doc.removeEventListener("keydown", stop, true)
        doc.removeEventListener("mousedown", stop, true)
        if (timer !== undefined) win.clearTimeout(timer)
        timer = undefined
        if (cancelPin === stop) cancelPin = null
    }
    const reapply = (): boolean => {
        if (!e.isConnected ||
            !e.contains(applied.anchorNode) || !e.contains(applied.focusNode))
            return false
        const selection = doc.getSelection()
        if (!selection) return false
        selection.setBaseAndExtent(
            applied.anchorNode,
            applied.anchorOffset,
            applied.focusNode,
            applied.focusOffset,
        )
        revealSelection(e)
        return true
    }
    const reverted = (selection: Selection): boolean =>
        selection.isCollapsed ||
        (previous !== null && sameSelection(selection, previous))
    const check = () => {
        if (!alive) return
        if (!e.isConnected) return stop()
        const selection = doc.getSelection()
        if (!selection) return stop()
        if (sameSelection(selection, applied)) return
        if (!e.contains(selection.focusNode)) return stop()
        // Only undo a move back to the pre-search selection or a bare caret.
        // A deliberate move anywhere else stands.
        if (!reverted(selection)) return stop()
        if (!reapply()) stop()
    }
    doc.addEventListener("selectionchange", check, true)
    // The Enter that submitted the prompt is still dispatching. Install the
    // user-input cancels on the next task so it cannot cancel itself.
    win.setTimeout(() => {
        if (!alive) return
        doc.addEventListener("keydown", stop, true)
        doc.addEventListener("mousedown", stop, true)
    }, 0)
    timer = win.setTimeout(stop, PIN_MS)
    cancelPin = stop
}

/** The next match's index for a flat snapshot, wrapping like Vim's
 * wrapscan. Forward starts just past a collapsed caret (or at the active
 * end of a selection); backward starts at the lower end. */
export function searchMatch(
    snap: Snapshot,
    query: string,
    backward: boolean,
): number | null {
    const start = Math.min(snap.selection.anchor, snap.selection.head)
    const end = Math.max(snap.selection.anchor, snap.selection.head)
    const collapsed = start === end
    const from = backward ? start : collapsed ? end + 1 : end
    return searchWrapIndex(snap.text(), query, from, backward)
}

/** The word under the caret for * and #, read from the selection start as
 * the flat lanes always have. */
export function wordUnderCaretText(snap: Snapshot): string | null {
    const text = snap.text()
    const bounds = wordTextBounds(
        text,
        Math.min(snap.selection.anchor, snap.selection.head),
        false,
    )
    return bounds ? text.slice(bounds[0], bounds[1]) : null
}

/** Select the next occurrence of a query, wrapping around like Vim's
 * wrapscan: forward from just past the caret, or backward from the
 * last match that ends at or before it, so the match the caret is
 * inside or starts on is skipped. The match is selected so it is
 * visible, and the next search starts at its edge, so n does not find
 * it again. The last search is left alone: only the prompting commands
 * remember a new one, so n always repeats the original direction and N
 * always the opposite. */
function searchEditor(e: HTMLElement, query: string, backward: boolean): boolean {
    cancelPin?.()
    if (!e || !query) return false
    if (e.isContentEditable) {
        const selection = e.ownerDocument.getSelection()
        if (!selection?.anchorNode || !selection.focusNode ||
            !e.contains(selection.anchorNode) || !e.contains(selection.focusNode)) return false
        const global = editorText(e)
        const focus = globalOffset(e, global, selection.focusNode, selection.focusOffset)
        if (focus === null) return false
        const anchor = selection.isCollapsed ? focus
            : globalOffset(e, global, selection.anchorNode, selection.anchorOffset)
        if (anchor === null) return false
        // Forward skips the match the caret is inside, as Vim does;
        // backward excludes the match whose start the caret is on.
        const from = backward
            ? Math.min(anchor, focus)
            : Math.max(anchor, focus) + (selection.isCollapsed ? 1 : 0)
        const index = searchWrapIndex(global.text, query, from, backward)
        if (index === null) return false
        const [anchorNode, anchorOffset] = globalPointToDom(global, index)
        const [focusNode, focusOffset] = globalPointToDom(global, index + query.length)
        if (!anchorNode || !focusNode || !e.contains(anchorNode) || !e.contains(focusNode))
            return false
        selection.setBaseAndExtent(anchorNode, anchorOffset, focusNode, focusOffset)
        revealSelection(e)
        return true
    }
    const surface = surfaceFor(e)
    if (siteKeyOnly(e) && !surface) {
        return applyToElem(e, input => {
            if (!isTextInput(input)) return false
            if (input.selectionStart === null || input.selectionEnd === null) return false
            const value = input.value
            const collapsed = input.selectionStart === input.selectionEnd
            const from = backward ? input.selectionStart
                : collapsed ? input.selectionEnd + 1 : input.selectionEnd
            const index = searchWrapIndex(value, query, from, backward)
            if (index === null) return false
            input.setSelectionRange(index, index + query.length)
            return true
        })
    }
    if (!surface) return false
    const index = searchMatch(surface.snapshot(), query, backward)
    if (index === null) return false
    surface.setSelection(index, index + query.length)
    return true
}

/** A search from a prompt or a word search: remember it on success, so
 * n repeats its direction and N the opposite one. */
function searchAndRemember(e: HTMLElement, query: string, backward: boolean): boolean {
    const found = searchEditor(e, query, backward)
    if (found) lastSearch.set(e, { query, backward })
    return found
}

/** The word under the caret, as Vim's * and # search it. */
function wordUnderCaret(e: HTMLElement): string | null {
    if (e.isContentEditable) {
        const model = blockCaret(e)
        if (!model) return null
        const bounds = wordTextBounds(model.text, model.textOffset, false)
        return bounds ? model.text.slice(bounds[0], bounds[1]) : null
    }
    const surface = surfaceFor(e)
    if (siteKeyOnly(e) && !surface) {
        return applyToElem(e, input => {
            if (!isTextInput(input)) return null
            if (input.selectionStart === null) return null
            const bounds = wordTextBounds(input.value, input.selectionStart, false)
            return bounds ? input.value.slice(bounds[0], bounds[1]) : null
        })
    }
    if (!surface) return null
    return wordUnderCaretText(surface.snapshot())
}

/** / : search forward for the words typed after the command, matched
 * literally rather than as a pattern. An empty query repeats the last
 * search, as Vim does. */
export function editor_search(e: HTMLElement, ...query: string[]): boolean {
    return searchFromPrompt(e, query.join(" "), false)
}

/** ? : search backward, the query likewise matched literally. */
export function editor_search_backward(e: HTMLElement, ...query: string[]): boolean {
    return searchFromPrompt(e, query.join(" "), true)
}

function searchFromPrompt(e: HTMLElement, query: string, backward: boolean): boolean {
    if (!e) return false
    const previous = selectionSnapshot(e)
    if (!query) {
        const last = lastSearch.get(e)
        const found = last ? searchEditor(e, last.query, backward) : false
        if (found) pinPromptMatch(e, selectionSnapshot(e), previous)
        return found
    }
    const found = searchAndRemember(e, query, backward)
    if (found) pinPromptMatch(e, selectionSnapshot(e), previous)
    return found
}

/** n : repeat the last search in the direction it was prompted with.
 * The remembered direction is never rewritten, so n after N goes
 * forward again. */
export function editor_search_next(e: HTMLElement): boolean {
    if (!e) return false
    const last = lastSearch.get(e)
    return last ? searchEditor(e, last.query, last.backward) : false
}

/** N : repeat the last search in the opposite direction, every time. */
export function editor_search_previous(e: HTMLElement): boolean {
    if (!e) return false
    const last = lastSearch.get(e)
    return last ? searchEditor(e, last.query, !last.backward) : false
}

/** * : search forward for the word under the caret. The word is
 * matched as a literal substring, not with Vim's word boundaries, so
 * a search for "foo" also lands inside "foobar". */
export const editor_search_word_forward = (e: HTMLElement) => {
    if (!e) return false
    const query = wordUnderCaret(e)
    return query === null ? false : searchAndRemember(e, query, false)
}

/** # : search backward for the word under the caret, likewise as a
 * literal substring rather than with Vim's word boundaries. */
export const editor_search_word_backward = (e: HTMLElement) => {
    if (!e) return false
    const query = wordUnderCaret(e)
    return query === null ? false : searchAndRemember(e, query, true)
}
