/** The opt-in Vim command surface, exposed as `vim.*`. Implementations
 * live in the modules in this directory; the metadata tells the content
 * proxy which command changes mode, consumes a register, arms a
 * character capture or returns a yank. */

import type { ModeName } from "../state"
import * as edit from "./edit"
import * as find from "./find"
import * as history from "./history"
import * as indent from "./indent"
import * as motion from "./motion"
import * as operator from "./operator"
import * as put from "./put"
import * as search from "./search"
import * as visual from "./visual"
import * as yank from "./yank"
import { SemanticKey, semanticKeyForMotion } from "./sites/keys"

/** How the Vim command proxy treats one command. */
export interface CommandMeta {
    /**
     * Mode entered when the command succeeds. Selecting and entering the
     * mode happen together so the next key cannot type over the selection.
     */
    enter?: ModeName
    /** Mode entered once the command has run, succeeded or not: it ends a
     * mode that blocks unmapped keys, so a failure cannot strand the user. */
    exit?: ModeName
    /** Wait for one captured character after the command succeeds (f/t/r). */
    arms?: boolean
    /** Finish a d/c/y operator: the result is an operator outcome, not a
     * plain command, so the proxy switches mode and stores yanks. */
    operator?: boolean
    /** Take the unnamed register as the arguments, ignoring any given. */
    register?: boolean
    /** Pass the key count as the last command argument (count-aware
     * commands such as 3x and 2dd handle it themselves instead of the
     * router repeating the command). */
    count?: boolean
    /** Return text for the unnamed register: charwise or linewise. */
    yank?: "charwise" | "linewise"
    /** A delete or change: store the returned text in the unnamed register
     * without copying it to the system clipboard. */
    delete?: boolean
    /** Native-key equivalent for key-only targets, used when the DOM path
     * declines. A function can derive it from the command arguments. */
    native?: SemanticKey | ((...args: any[]) => SemanticKey | null)
}

export const vimCommands = {
    // Search.
    search: search.editor_search,
    search_backward: search.editor_search_backward,
    search_next: search.editor_search_next,
    search_previous: search.editor_search_previous,
    search_word_forward: search.editor_search_word_forward,
    search_word_backward: search.editor_search_word_backward,
    // Find, replace and the one-key capture.
    find: find.vim_find,
    till: find.vim_till,
    find_backward: find.vim_find_backward,
    till_backward: find.vim_till_backward,
    replace: find.vim_replace,
    char_apply: find.vim_char_apply,
    char_cancel: find.vim_char_cancel,
    find_repeat: find.vim_find_repeat,
    find_repeat_reverse: find.vim_find_repeat_reverse,
    // Indent.
    indent: indent.editor_indent,
    outdent: indent.editor_outdent,
    visual_indent: indent.visual_indent,
    visual_outdent: indent.visual_outdent,
    visual_line_indent: indent.visual_line_indent,
    visual_line_outdent: indent.visual_line_outdent,
    // Visual mode.
    visual_motion: visual.visual_motion,
    visual_forward_char: visual.visual_forward_char,
    visual_backward_char: visual.visual_backward_char,
    visual_next_line: visual.visual_next_line,
    visual_previous_line: visual.visual_previous_line,
    visual_swap_ends: visual.visual_swap_ends,
    visual_inside_quotes: visual.visual_inside_quotes,
    visual_around_quotes: visual.visual_around_quotes,
    visual_inside_parens: visual.visual_inside_parens,
    visual_around_parens: visual.visual_around_parens,
    visual_inside_single_quotes: visual.visual_inside_single_quotes,
    visual_around_single_quotes: visual.visual_around_single_quotes,
    visual_inside_backticks: visual.visual_inside_backticks,
    visual_around_backticks: visual.visual_around_backticks,
    visual_inside_brackets: visual.visual_inside_brackets,
    visual_around_brackets: visual.visual_around_brackets,
    visual_inside_word: visual.visual_inside_word,
    visual_around_word: visual.visual_around_word,
    visual_inside_big_word: visual.visual_inside_big_word,
    visual_around_big_word: visual.visual_around_big_word,
    visual_inside_paragraph: visual.visual_inside_paragraph,
    visual_around_paragraph: visual.visual_around_paragraph,
    visual_line_start: visual.visual_line_start,
    visual_line_next: visual.visual_line_next,
    visual_line_previous: visual.visual_line_previous,
    visual_line_motion: visual.visual_line_motion,
    visual_line_swap_ends: visual.visual_line_swap_ends,
    visual_line_to_char: visual.visual_line_to_char,
    visual_forward_word: visual.visual_forward_word,
    visual_backward_word: visual.visual_backward_word,
    visual_delete: visual.visual_delete,
    visual_line_delete: visual.visual_line_delete,
    visual_yank: visual.visual_yank,
    visual_deselect: visual.visual_deselect,
    visual_line_deselect: visual.visual_line_deselect,
    visual_change: visual.visual_change,
    visual_line_change: visual.visual_line_change,
    visual_line_yank: visual.visual_line_yank,
    visual_put: visual.visual_put,
    visual_line_put: visual.visual_line_put,
    // Operators.
    operator_start: operator.operator_start,
    operator_cancel: operator.operator_cancel,
    operator_apply: operator.operator_apply,
    // Motions.
    motion: motion.vim_motion,
    forward_char: motion.vim_forward_char,
    backward_char: motion.vim_backward_char,
    next_line: motion.vim_next_line,
    previous_line: motion.vim_previous_line,
    forward_word: motion.vim_forward_word,
    backward_word: motion.vim_backward_word,
    // Delete and change.
    delete_under_caret: edit.delete_under_caret,
    delete_to_line_end: edit.delete_to_line_end,
    delete_line: edit.delete_line,
    change_line: edit.change_line,
    // Open line and put.
    open_below: put.open_below,
    open_above: put.open_above,
    put_after: put.put_after,
    put_before: put.put_before,
    // Yank and native history.
    yank_to_line_end: yank.yank_to_line_end,
    undo: history.undo,
    redo: history.redo,
}

export const vimCommandMeta: Record<string, CommandMeta> = {
    // Key-only fallbacks, used when the DOM path declines.
    motion: { native: (motion?: string) => motion ? semanticKeyForMotion(motion) : null },
    forward_char: { native: "forward_char" },
    backward_char: { native: "backward_char" },
    next_line: { native: "next_line" },
    previous_line: { native: "previous_line" },
    forward_word: { native: "forward_word" },
    backward_word: { native: "backward_word" },
    delete_under_caret: { native: "delete_char", delete: true, count: true },
    delete_to_line_end: { native: "delete_to_line_end", delete: true },
    delete_line: { delete: true },
    change_line: { delete: true },
    undo: { native: "undo" },
    redo: { native: "redo" },
    // Mode transitions.
    visual_line_start: { enter: "visualline" },
    visual_line_to_char: { enter: "visual" },
    open_below: { enter: "insert", native: "open_below" },
    open_above: { enter: "insert", native: "open_above" },
    operator_start: { enter: "operator", count: true },
    operator_cancel: { enter: "normal" },
    char_cancel: { enter: "normal" },
    find: { arms: true },
    till: { arms: true },
    find_backward: { arms: true },
    till_backward: { arms: true },
    replace: { arms: true },
    visual_delete: { exit: "normal", delete: true },
    visual_line_delete: { exit: "normal", delete: true },
    visual_change: { exit: "insert", delete: true },
    visual_line_change: { exit: "insert", delete: true },
    visual_put: { exit: "normal", register: true },
    visual_line_put: { exit: "normal", register: true },
    visual_indent: { exit: "normal" },
    visual_outdent: { exit: "normal" },
    visual_line_indent: { exit: "normal" },
    visual_line_outdent: { exit: "normal" },
    char_apply: { operator: true },
    operator_apply: { operator: true, count: true },
    // Registers.
    put_after: { register: true },
    put_before: { register: true },
    visual_yank: { yank: "charwise", exit: "normal" },
    visual_line_yank: { yank: "linewise", exit: "normal" },
    yank_to_line_end: { yank: "charwise" },
}
