/** The opt-in Vim command surface, exposed as `vim.*`.
 *
 * This file is the command layer: each entry receives a `CommandContext` and
 * returns an `Outcome` (register, clipboard, mode). The engine functions in
 * this directory still do the actual work and are substrate-aware; the
 * adapter-v2 migration (docs/REARCHITECTURE_PLAN.md, Phase 3) moves that work
 * into the editor adapters and lets these wrappers disappear.
 *
 * What lives here that used to live in `vimCommandMeta`: the mode a command
 * enters, whether it takes the register, what it returns to the register, and
 * the native-key fallback for key-only targets. Keeping it in the command
 * entry means the dispatch layer has no command vocabulary.
 */

import type { CommandContext, CommandFn, Outcome } from "./command"
import { done, repeat, repeatedDelete } from "./command"
import * as edit from "./edit"
import * as find from "./find_commands"
import * as history from "./history"
import * as motion from "./motion"
import * as operator from "./operator_commands"
import * as put from "./put"
import * as search from "./search"
import * as visual from "./visual_commands"
import * as yank from "./yank"
import { SemanticKey } from "./sites/keys"

/** A counted command that was repeatable in the old dispatch. */
const loop = (
    ctx: CommandContext,
    step: () => unknown,
): Outcome => done(repeat(ctx.count, step))

const loopAsync = async (
    ctx: CommandContext,
    step: () => boolean | Promise<boolean>,
): Promise<Outcome> => {
    let ok = false
    for (let index = 0; index < Math.max(1, ctx.count); index++) {
        if (!await step()) break
        ok = true
    }
    return done(ok)
}

async function indentShift(
    ctx: CommandContext,
    shift: 1 | -1,
    linewise: boolean,
): Promise<Outcome> {
    const adapter = ctx.adapter
    if (!adapter) return { ok: false, ...(linewise ? { mode: "normal" } : {}) }
    const times = linewise ? 1 : Math.max(1, ctx.count)
    let ok = false
    for (let index = 0; index < times; index++) {
        const result = await adapter.indent(shift, linewise)
        if (!result.ok) break
        ok = true
    }
    return { ok, ...(linewise ? { mode: "normal" } : {}) }
}

export const vimCommands: Record<string, CommandFn> = {
    // ------------------------------------------------------------ search
    search: ctx =>
        done(
            repeat(ctx.count, () =>
                search.editor_search(ctx.editor, ...ctx.args)),
        ),
    search_backward: ctx =>
        done(
            repeat(ctx.count, () =>
                search.editor_search_backward(ctx.editor, ...ctx.args)),
        ),
    search_next: ctx =>
        loop(ctx, () => search.editor_search_next(ctx.editor)),
    search_previous: ctx =>
        loop(ctx, () => search.editor_search_previous(ctx.editor)),
    search_word_forward: ctx =>
        loop(ctx, () => search.editor_search_word_forward(ctx.editor)),
    search_word_backward: ctx =>
        loop(ctx, () => search.editor_search_word_backward(ctx.editor)),

    // ------------------------------------- find, replace, one-key capture
    find: ctx => find.vim_find(ctx),
    till: ctx => find.vim_till(ctx),
    find_backward: ctx => find.vim_find_backward(ctx),
    till_backward: ctx => find.vim_till_backward(ctx),
    replace: ctx => find.vim_replace(ctx),
    char_apply: ctx => find.vim_char_apply(ctx),
    char_cancel: () => find.vim_char_cancel(),
    find_repeat: ctx => loop(ctx, () => find.vim_find_repeat(ctx)),
    find_repeat_reverse: ctx =>
        loop(ctx, () => find.vim_find_repeat_reverse(ctx)),

    // ------------------------------------------------------------ indent
    indent: ctx => indentShift(ctx, 1, false),
    outdent: ctx => indentShift(ctx, -1, false),
    visual_indent: ctx => indentShift(ctx, 1, true),
    visual_outdent: ctx => indentShift(ctx, -1, true),
    visual_line_indent: ctx => indentShift(ctx, 1, true),
    visual_line_outdent: ctx => indentShift(ctx, -1, true),

    // ------------------------------------------------------- visual mode
    visual_motion: ctx => visual.visual_motion(ctx),
    visual_forward_char: ctx => visual.visual_forward_char(ctx),
    visual_backward_char: ctx => visual.visual_backward_char(ctx),
    visual_next_line: ctx => visual.visual_next_line(ctx),
    visual_previous_line: ctx => visual.visual_previous_line(ctx),
    visual_swap_ends: ctx => visual.visual_swap_ends(ctx),
    visual_inside_quotes: ctx => visual.visual_inside_quotes(ctx),
    visual_around_quotes: ctx => visual.visual_around_quotes(ctx),
    visual_inside_parens: ctx => visual.visual_inside_parens(ctx),
    visual_around_parens: ctx => visual.visual_around_parens(ctx),
    visual_inside_single_quotes: ctx => visual.visual_inside_single_quotes(ctx),
    visual_around_single_quotes: ctx => visual.visual_around_single_quotes(ctx),
    visual_inside_backticks: ctx => visual.visual_inside_backticks(ctx),
    visual_around_backticks: ctx => visual.visual_around_backticks(ctx),
    visual_inside_brackets: ctx => visual.visual_inside_brackets(ctx),
    visual_around_brackets: ctx => visual.visual_around_brackets(ctx),
    visual_inside_word: ctx => visual.visual_inside_word(ctx),
    visual_around_word: ctx => visual.visual_around_word(ctx),
    visual_inside_big_word: ctx => visual.visual_inside_big_word(ctx),
    visual_around_big_word: ctx => visual.visual_around_big_word(ctx),
    visual_inside_paragraph: ctx => visual.visual_inside_paragraph(ctx),
    visual_around_paragraph: ctx => visual.visual_around_paragraph(ctx),
    visual_line_start: ctx => visual.visual_line_start(ctx),
    visual_line_next: ctx => visual.visual_line_next(ctx),
    visual_line_previous: ctx => visual.visual_line_previous(ctx),
    visual_line_motion: ctx => visual.visual_line_motion(ctx),
    visual_line_swap_ends: ctx => visual.visual_line_swap_ends(ctx),
    visual_line_to_char: ctx => visual.visual_line_to_char(ctx),
    visual_forward_word: ctx => visual.visual_forward_word(ctx),
    visual_backward_word: ctx => visual.visual_backward_word(ctx),
    visual_delete: ctx => visual.visual_delete(ctx),
    visual_line_delete: ctx => visual.visual_line_delete(ctx),
    visual_yank: ctx => visual.visual_yank(ctx),
    visual_deselect: ctx => visual.visual_deselect(ctx),
    visual_line_deselect: ctx => visual.visual_line_deselect(ctx),
    visual_change: ctx => visual.visual_change(ctx),
    visual_line_change: ctx => visual.visual_line_change(ctx),
    visual_line_yank: ctx => visual.visual_line_yank(ctx),
    visual_put: ctx => visual.visual_put(ctx),
    visual_line_put: ctx => visual.visual_line_put(ctx),

    // ---------------------------------------------------------- operators
    operator_start: ctx => operator.operator_start(ctx),
    operator_cancel: () => ({ mode: "normal" }),
    operator_apply: ctx => operator.operator_apply(ctx),

    // ------------------------------------------------------------ motions
    motion: ctx => motion.vim_motion(ctx),
    forward_char: ctx => motion.vim_forward_char(ctx),
    backward_char: ctx => motion.vim_backward_char(ctx),
    next_line: ctx => motion.vim_next_line(ctx),
    previous_line: ctx => motion.vim_previous_line(ctx),
    forward_word: ctx => motion.vim_forward_word(ctx),
    backward_word: ctx => motion.vim_backward_word(ctx),

    // ------------------------------------------------------- delete/change
    delete_under_caret: ctx => edit.delete_under_caret(ctx),
    delete_to_line_end: ctx => edit.delete_to_line_end(ctx),
    delete_line: ctx =>
        repeatedDelete(ctx.count, () => edit.delete_line(ctx.editor)),
    change_line: ctx =>
        repeatedDelete(ctx.count, () => edit.change_line(ctx.editor)),

    // ------------------------------------------------------ open line/put
    // `o`/`O` on a key-only mirror have no surface path: the page's own key
    // recipe is the whole command, and it still has to enter insert mode.
    open_below: ctx => put.open_below(ctx),
    open_above: ctx => put.open_above(ctx),
    put_after: ctx => put.put_after(ctx),
    put_before: ctx => put.put_before(ctx),

    // ----------------------------------------------------- yank/history
    yank_to_line_end: ctx => yank.yank_to_line_end(ctx),
    undo: ctx => loopAsync(ctx, () => history.undo(ctx.editor)),
    redo: ctx => loopAsync(ctx, () => history.redo(ctx.editor)),
}

/** Native-key equivalents for key-only targets, used only when the command
 * declined. This is the one survivor of `CommandMeta`: the adapter-v2 mirror
 * owns it in Phase 3. */
export type NativeFallback =
    | SemanticKey
    | ((args: readonly string[]) => SemanticKey | null)

export const nativeFallbacks: Record<string, NativeFallback> = {
    undo: "undo",
    redo: "redo",
}
