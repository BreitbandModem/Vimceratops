/** Search helpers for the editor POC: literal /, ?, n, N, * and #.
 * Re-exported by `editor.ts`, which keeps the `text.*` command surface
 * unchanged. */

import { state } from "../state"
import { Snapshot } from "./snapshot"
import { adapterFor } from "../editor/resolve"
import type { EditorAdapter } from "../editor/contract"
import { isDomEditor } from "./native_selection"
import { searchWrapIndex, wordTextBounds } from "./text"
import { revealSelection } from "./reveal"

/** The last editor search, for n and N. It lives in `state.search` so the
 * remembered direction has one owner. */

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
    if (!isDomEditor(e) || !applied) return
    // Model editors own their selection in their own state. Re-applying a
    // DOM selection after a programmatic edit would feed stale offsets back
    // into the model through its DOM-to-state selection sync.
    if (adapterFor(e)?.kind === "model") return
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

/** The next match's index for a snapshot, wrapping like Vim's wrapscan.
 * Forward starts just past a collapsed caret (or at the active end of a
 * selection); backward starts at the lower end. The DOM lane's old
 * `from` arithmetic was exactly this over whole-editor offsets, so the
 * migrated contenteditable path shares it with the flat lane. */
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
export function searchEditorWith(
    adapter: EditorAdapter,
    e: HTMLElement,
    query: string,
    backward: boolean,
): boolean {
    cancelPin?.()
    if (!e || !query) return false
    if (!adapter.search(query, backward ? "backward" : "forward"))
        return false
    adapter.reveal()
    return true
}

function searchEditor(e: HTMLElement, query: string, backward: boolean): boolean {
    const adapter = adapterFor(e)
    return adapter ? searchEditorWith(adapter, e, query, backward) : false
}

function searchAndRememberWith(
    adapter: EditorAdapter,
    e: HTMLElement,
    query: string,
    backward: boolean,
): boolean {
    const found = searchEditorWith(adapter, e, query, backward)
    if (found) state.search = { query, backward }
    return found
}

/** A search from a prompt or a word search: remember it on success, so
 * n repeats its direction and N the opposite one. */
function searchAndRemember(e: HTMLElement, query: string, backward: boolean): boolean {
    const found = searchEditor(e, query, backward)
    if (found) state.search = { query, backward }
    return found
}

/** The word under the caret, as Vim's * and # search it. The adapter
 * selects it, so every substrate reads the same word, then restores the
 * original selection. */
export function wordUnderCaretWith(
    adapter: EditorAdapter,
    _e: HTMLElement,
): string | null {
    const saved = adapter.saveSelection()
    if (!adapter.selectObject("word", false)) {
        adapter.restoreSelection(saved)
        return null
    }
    const text = adapter.selectionText()
    adapter.restoreSelection(saved)
    return text
}

function wordUnderCaret(e: HTMLElement): string | null {
    const adapter = adapterFor(e)
    return adapter ? wordUnderCaretWith(adapter, e) : null
}

/** / : search forward for the words typed after the command, matched
 * literally and case-insensitively rather than as a pattern. An empty
 * query repeats the last search, as Vim does. */
export function editor_search(e: HTMLElement, ...query: string[]): boolean {
    return searchFromPrompt(e, query.join(" "), false)
}

/** ? : search backward, the query likewise matched literally and
 * case-insensitively. */
export function editor_search_backward(e: HTMLElement, ...query: string[]): boolean {
    return searchFromPrompt(e, query.join(" "), true)
}

function searchFromPrompt(e: HTMLElement, query: string, backward: boolean): boolean {
    if (!e) return false
    const previous = selectionSnapshot(e)
    if (!query) {
        const last = state.search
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
    const last = state.search
    return last ? searchEditor(e, last.query, last.backward) : false
}

/** N : repeat the last search in the opposite direction, every time. */
export function editor_search_previous(e: HTMLElement): boolean {
    if (!e) return false
    const last = state.search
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

// ---------------------------------------------------------- adapter entry

/** Prompt search through an adapter the command context already resolved. */
export function searchWith(
    adapter: EditorAdapter,
    e: HTMLElement,
    query: string,
    backward: boolean,
): boolean {
    if (!e) return false
    const previous = selectionSnapshot(e)
    const found = query
        ? searchAndRememberWith(adapter, e, query, backward)
        : state.search
            ? searchEditorWith(adapter, e, state.search.query, backward)
            : false
    if (found) pinPromptMatch(e, selectionSnapshot(e), previous)
    return found
}

export function searchNextWith(
    adapter: EditorAdapter,
    e: HTMLElement,
): boolean {
    const last = state.search
    return e && last
        ? searchEditorWith(adapter, e, last.query, last.backward)
        : false
}

export function searchPreviousWith(
    adapter: EditorAdapter,
    e: HTMLElement,
): boolean {
    const last = state.search
    return e && last
        ? searchEditorWith(adapter, e, last.query, !last.backward)
        : false
}

export function searchWordWith(
    adapter: EditorAdapter,
    e: HTMLElement,
    backward: boolean,
): boolean {
    const query = wordUnderCaretWith(adapter, e)
    return query === null
        ? false
        : searchAndRememberWith(adapter, e, query, backward)
}

/** gn/gN and their operator forms: select the current or next match of
 * the last remembered search, without changing its direction. */
export function searchMatchWith(
    adapter: EditorAdapter,
    e: HTMLElement,
    direction: "forward" | "backward",
    count = 1,
    extend = false,
): boolean {
    cancelPin?.()
    const last = state.search
    if (!e || !last) return false
    const found = adapter.searchMatch(
        last.query,
        direction,
        count,
        extend,
    )
    if (found) adapter.reveal()
    return found
}
