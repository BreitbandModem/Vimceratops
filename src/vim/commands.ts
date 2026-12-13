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
import {
    deleted,
    done,
    entered,
    operatorResult,
    repeat,
    repeatedDelete,
    yanked,
} from "./command"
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
import { SemanticKey } from "./sites/keys"

/** A counted command that was repeatable in the old dispatch. */
const loop = (
    ctx: CommandContext,
    step: () => unknown,
): Outcome => done(repeat(ctx.count, step))

const yankSelection = (
    text: string | null,
    linewise: boolean,
): Outcome => yanked(text, linewise, "normal")

const visualEdit = (
    result: ReturnType<typeof visual.visual_delete>,
    mode: "normal" | "insert",
): Promise<Outcome> => deleted(result, mode)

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
    find: ctx => entered(find.vim_find(ctx.editor), "char"),
    till: ctx => entered(find.vim_till(ctx.editor), "char"),
    find_backward: ctx => entered(find.vim_find_backward(ctx.editor), "char"),
    till_backward: ctx => entered(find.vim_till_backward(ctx.editor), "char"),
    replace: ctx => entered(find.vim_replace(ctx.editor), "char"),
    char_apply: ctx =>
        operatorResult(find.vim_char_apply(ctx.editor, ctx.args[0])),
    char_cancel: () => ({ mode: "normal" }),
    find_repeat: ctx =>
        loop(ctx, () => find.vim_find_repeat(ctx.editor)),
    find_repeat_reverse: ctx =>
        loop(ctx, () => find.vim_find_repeat_reverse(ctx.editor)),

    // ------------------------------------------------------------ indent
    indent: ctx => loop(ctx, () => indent.editor_indent(ctx.editor)),
    outdent: ctx => loop(ctx, () => indent.editor_outdent(ctx.editor)),
    visual_indent: async ctx => ({
        ok: await indent.visual_indent(ctx.editor),
        mode: "normal",
    }),
    visual_outdent: async ctx => ({
        ok: await indent.visual_outdent(ctx.editor),
        mode: "normal",
    }),
    visual_line_indent: async ctx => ({
        ok: await indent.visual_line_indent(ctx.editor),
        mode: "normal",
    }),
    visual_line_outdent: async ctx => ({
        ok: await indent.visual_line_outdent(ctx.editor),
        mode: "normal",
    }),

    // ------------------------------------------------------- visual mode
    visual_motion: ctx =>
        loop(ctx, () => visual.visual_motion(ctx.editor, ctx.args[0])),
    visual_forward_char: ctx =>
        loop(ctx, () => visual.visual_forward_char(ctx.editor)),
    visual_backward_char: ctx =>
        loop(ctx, () => visual.visual_backward_char(ctx.editor)),
    visual_next_line: ctx =>
        loop(ctx, () => visual.visual_next_line(ctx.editor)),
    visual_previous_line: ctx =>
        loop(ctx, () => visual.visual_previous_line(ctx.editor)),
    visual_swap_ends: ctx =>
        loop(ctx, () => visual.visual_swap_ends(ctx.editor)),
    visual_inside_quotes: ctx => done(visual.visual_inside_quotes(ctx.editor)),
    visual_around_quotes: ctx => done(visual.visual_around_quotes(ctx.editor)),
    visual_inside_parens: ctx => done(visual.visual_inside_parens(ctx.editor)),
    visual_around_parens: ctx => done(visual.visual_around_parens(ctx.editor)),
    visual_inside_single_quotes: ctx =>
        done(visual.visual_inside_single_quotes(ctx.editor)),
    visual_around_single_quotes: ctx =>
        done(visual.visual_around_single_quotes(ctx.editor)),
    visual_inside_backticks: ctx =>
        done(visual.visual_inside_backticks(ctx.editor)),
    visual_around_backticks: ctx =>
        done(visual.visual_around_backticks(ctx.editor)),
    visual_inside_brackets: ctx =>
        done(visual.visual_inside_brackets(ctx.editor)),
    visual_around_brackets: ctx =>
        done(visual.visual_around_brackets(ctx.editor)),
    visual_inside_word: ctx => done(visual.visual_inside_word(ctx.editor)),
    visual_around_word: ctx => done(visual.visual_around_word(ctx.editor)),
    visual_inside_big_word: ctx =>
        done(visual.visual_inside_big_word(ctx.editor)),
    visual_around_big_word: ctx =>
        done(visual.visual_around_big_word(ctx.editor)),
    visual_inside_paragraph: ctx =>
        done(visual.visual_inside_paragraph(ctx.editor)),
    visual_around_paragraph: ctx =>
        done(visual.visual_around_paragraph(ctx.editor)),
    visual_line_start: ctx =>
        entered(visual.visual_line_start(ctx.editor), "visualline"),
    visual_line_next: ctx =>
        loop(ctx, () => visual.visual_line_next(ctx.editor)),
    visual_line_previous: ctx =>
        loop(ctx, () => visual.visual_line_previous(ctx.editor)),
    visual_line_motion: ctx =>
        loop(ctx, () => visual.visual_line_motion(ctx.editor, ctx.args[0])),
    visual_line_swap_ends: ctx =>
        loop(ctx, () => visual.visual_line_swap_ends(ctx.editor)),
    visual_line_to_char: ctx =>
        entered(visual.visual_line_to_char(ctx.editor), "visual"),
    visual_forward_word: ctx =>
        loop(ctx, () => visual.visual_forward_word(ctx.editor)),
    visual_backward_word: ctx =>
        loop(ctx, () => visual.visual_backward_word(ctx.editor)),
    visual_delete: ctx => visualEdit(visual.visual_delete(ctx.editor), "normal"),
    visual_line_delete: ctx =>
        visualEdit(visual.visual_line_delete(ctx.editor), "normal"),
    visual_yank: ctx =>
        yankSelection(visual.visual_yank(ctx.editor), false),
    visual_deselect: ctx => done(visual.visual_deselect(ctx.editor)),
    visual_line_deselect: ctx => done(visual.visual_line_deselect(ctx.editor)),
    visual_change: ctx => visualEdit(visual.visual_change(ctx.editor), "insert"),
    visual_line_change: ctx =>
        visualEdit(visual.visual_line_change(ctx.editor), "insert"),
    visual_line_yank: ctx =>
        yankSelection(visual.visual_line_yank(ctx.editor), true),
    visual_put: ctx => {
        const register = ctx.state.register
        return Promise.resolve(
            visual.visual_put(ctx.editor, register?.text, register?.linewise),
        ).then(ok => ({ ok, mode: "normal" as const }))
    },
    visual_line_put: ctx => {
        const register = ctx.state.register
        return Promise.resolve(
            visual.visual_line_put(
                ctx.editor,
                register?.text,
                register?.linewise,
            ),
        ).then(ok => ({ ok, mode: "normal" as const }))
    },

    // ---------------------------------------------------------- operators
    operator_start: ctx =>
        entered(
            operator.operator_start(ctx.editor, ctx.args[0], ctx.count),
            "operator",
        ),
    operator_cancel: () => ({ mode: "normal" }),
    operator_apply: ctx =>
        operatorResult(
            operator.operator_apply(ctx.editor, ctx.args[0], ctx.count),
        ),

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
    undo: ctx => loop(ctx, () => history.undo(ctx.editor)),
    redo: ctx => loop(ctx, () => history.redo(ctx.editor)),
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
