/** Search helpers for the editor POC: literal /, ?, n, N, * and #.
 * Re-exported by `editor.ts`, which keeps the `text.*` command surface
 * unchanged. */

import { applyToElem, isTextInput } from "../editor_utils"
import { searchWrapIndex, wordTextBounds } from "./text"
import {
    blockCaret,
    editorText,
    globalOffset,
    globalPointToDom,
} from "./dom"

/** The last editor search per editor, for n and N. */
const lastSearch = new WeakMap<HTMLElement, { query: string, backward: boolean }>()

/** Select the next occurrence of a query, wrapping around like Vim's
 * wrapscan: forward from just past the caret, or backward from the
 * last match that ends at or before it, so the match the caret is
 * inside or starts on is skipped. The match is selected so it is
 * visible, and the next search starts at its edge, so n does not find
 * it again. The last search is left alone: only the prompting commands
 * remember a new one, so n always repeats the original direction and N
 * always the opposite. */
function searchEditor(e: HTMLElement, query: string, backward: boolean): boolean {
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
        return true
    }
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
    return applyToElem(e, input => {
        if (!isTextInput(input)) return null
        if (input.selectionStart === null) return null
        const bounds = wordTextBounds(input.value, input.selectionStart, false)
        return bounds ? input.value.slice(bounds[0], bounds[1]) : null
    })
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
    if (!query) {
        const last = lastSearch.get(e)
        return last ? searchEditor(e, last.query, backward) : false
    }
    return searchAndRemember(e, query, backward)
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
