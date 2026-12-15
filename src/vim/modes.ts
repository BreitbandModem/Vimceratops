/** Editor-Vim key policy and default mode maps.
 *
 * Extracted from Tridactyl's editor layer. The status-indicator helpers
 * moved to the guest's own UI. */

import type { Key } from "../keys"

/** The command that leaves operator-pending mode and clears its state. */
export const editorOperatorCancelCommand = "vim.operator_cancel"

/** The command that leaves one-character capture mode. */
export const editorCharCancelCommand = "vim.char_cancel"

const editorModifierKeys = new Set([
    "Control",
    "Meta",
    "Alt",
    "Shift",
    "AltGraph",
    "OS",
])

/** A keydown that is a real key rather than a keyup or a bare modifier.
 * Bare modifiers must not abort a pending operator: Shift is pressed
 * before uppercase motions such as E or $. */
export function isEditorKeyDown(key: Key): boolean {
    return !key.keyup && !editorModifierKeys.has(key.key)
}

/** A key that would edit text if it reached the page. The Vim modes
 * swallow these when they are unmapped, so they cannot type or delete
 * behind the mode's back. */
export function isEditorBlockableKey(key: Key): boolean {
    return isEditorKeyDown(key) &&
        !key.ctrlKey && !key.altKey && !key.metaKey &&
        (key.isPrintable() ||
            ["Backspace", "Delete", "Enter"].includes(key.key))
}

/** Default visual-mode maps. */
export const editorVisualMaps: Record<string, string> = {
        // Leaving the mode deselects: the caret lands on the selection's
        // own end, as in Vim.
        "<Escape>": "composite vim.visual_deselect ; mode normal",
        "<C-[>": "composite vim.visual_deselect ; mode normal",
        h: "vim.visual_backward_char",
        j: "vim.visual_next_line",
        k: "vim.visual_previous_line",
        l: "vim.visual_forward_char",
        o: "vim.visual_swap_ends",
        // Convert to linewise over both ends' lines, as Vim's V does.
        V: "vim.visual_line_start",
        w: "vim.visual_forward_word",
        b: "vim.visual_backward_word",
        W: "vim.visual_motion big_word",
        B: "vim.visual_motion backward_big_word",
        e: "vim.visual_motion word_end",
        E: "vim.visual_motion big_word_end",
        ge: "vim.visual_motion backward_word_end",
        gE: "vim.visual_motion backward_big_word_end",
        "0": "vim.visual_motion line_start",
        "^": "vim.visual_motion line_first_nonblank",
        _: "vim.visual_motion line_first_nonblank",
        $: "vim.visual_motion line_end",
        "%": "vim.visual_motion matching_bracket",
        "{": "vim.visual_motion previous_paragraph",
        "}": "vim.visual_motion next_paragraph",
        gg: "vim.visual_motion document_start",
        G: "vim.visual_motion document_end",
        gn: "vim.search_match_forward",
        gN: "vim.search_match_backward",
        "<C-u>": "vim.visual_motion half_page_up",
        "<C-d>": "vim.visual_motion half_page_down",
        d: "vim.visual_delete",
        x: "vim.visual_delete",
        c: "vim.visual_change",
        y: "vim.visual_yank",
        p: "vim.visual_put",
        "i\"": "vim.visual_inside_quotes",
        "a\"": "vim.visual_around_quotes",
        "i'": "vim.visual_inside_single_quotes",
        "a'": "vim.visual_around_single_quotes",
        "i`": "vim.visual_inside_backticks",
        "a`": "vim.visual_around_backticks",
        "i(": "vim.visual_inside_parens",
        "a(": "vim.visual_around_parens",
        ib: "vim.visual_inside_brackets",
        ab: "vim.visual_around_brackets",
        iw: "vim.visual_inside_word",
        aw: "vim.visual_around_word",
        iW: "vim.visual_inside_big_word",
        aW: "vim.visual_around_big_word",
        ip: "vim.visual_inside_paragraph",
        ap: "vim.visual_around_paragraph",
        ">": "vim.visual_indent",
        "<": "vim.visual_outdent",
    }

/** Default visual-line maps. */
export const editorVisualLineMaps: Record<string, string> = {
        // Leaving the mode deselects into the focus line's start: the
        // block-range selection has no text-level caret of its own.
        "<Escape>": "composite vim.visual_line_deselect ; mode normal",
        "<C-[>": "composite vim.visual_line_deselect ; mode normal",
        j: "vim.visual_line_next",
        k: "vim.visual_line_previous",
        gg: "vim.visual_line_motion document_start",
        G: "vim.visual_line_motion document_end",
        o: "vim.visual_line_swap_ends",
        // Convert the selected lines back to a characterwise selection.
        v: "vim.visual_line_to_char",
        d: "vim.visual_line_delete",
        x: "vim.visual_line_delete",
        c: "vim.visual_line_change",
        y: "vim.visual_line_yank",
        p: "vim.visual_line_put",
        ">": "vim.visual_line_indent",
        "<": "vim.visual_line_outdent",
    }

/** Default operator-pending maps. */
export const editorOperatorMaps: Record<string, string> = {
        "<Escape>": "vim.operator_cancel",
        "<C-[>": "vim.operator_cancel",
        w: "vim.operator_apply w",
        b: "vim.operator_apply b",
        W: "vim.operator_apply big_word",
        B: "vim.operator_apply backward_big_word",
        e: "vim.operator_apply word_end",
        E: "vim.operator_apply big_word_end",
        ge: "vim.operator_apply backward_word_end",
        gE: "vim.operator_apply backward_big_word_end",
        "0": "vim.operator_apply line_start",
        "^": "vim.operator_apply line_first_nonblank",
        _: "vim.operator_apply line_first_nonblank",
        $: "vim.operator_apply line_end",
        "%": "vim.operator_apply matching_bracket",
        "{": "vim.operator_apply previous_paragraph",
        "}": "vim.operator_apply next_paragraph",
        gg: "vim.operator_apply document_start",
        G: "vim.operator_apply document_end",
        gn: "vim.operator_apply search_match_forward",
        gN: "vim.operator_apply search_match_backward",
        "<C-u>": "vim.operator_apply half_page_up",
        "<C-d>": "vim.operator_apply half_page_down",
        f: "vim.find",
        t: "vim.till",
        F: "vim.find_backward",
        T: "vim.till_backward",
        d: "vim.operator_apply line",
        c: "vim.operator_apply line",
        "i(": "vim.operator_apply inside_parens",
        "a(": "vim.operator_apply around_parens",
        ib: "vim.operator_apply inside_brackets",
        ab: "vim.operator_apply around_brackets",
        "i\"": "vim.operator_apply inside_quotes",
        "a\"": "vim.operator_apply around_quotes",
        "i'": "vim.operator_apply inside_single_quotes",
        "a'": "vim.operator_apply around_single_quotes",
        "i`": "vim.operator_apply inside_backticks",
        "a`": "vim.operator_apply around_backticks",
        iw: "vim.operator_apply inside_word",
        aw: "vim.operator_apply around_word",
        iW: "vim.operator_apply inside_big_word",
        aW: "vim.operator_apply around_big_word",
        ip: "vim.operator_apply inside_paragraph",
        ap: "vim.operator_apply around_paragraph",
        y: "vim.operator_apply line",
    }
