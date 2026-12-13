/** `/`, `?`, `n`, `N`, `*` and `#` as adapter commands. */

import type { CommandContext, Outcome } from "./command"
import { done, repeat } from "./command"
import * as searchLib from "./search"

function step(ctx: CommandContext, run: () => boolean): Outcome {
    return done(repeat(ctx.count, run))
}

export const search = (ctx: CommandContext): Outcome => step(ctx, () => {
    const adapter = ctx.adapter
    return !!adapter && searchLib.searchWith(
        adapter, ctx.editor, ctx.args.join(" "), false)
})

export const search_backward = (ctx: CommandContext): Outcome =>
    step(ctx, () => {
        const adapter = ctx.adapter
        return !!adapter && searchLib.searchWith(
            adapter, ctx.editor, ctx.args.join(" "), true)
    })

export const search_next = (ctx: CommandContext): Outcome =>
    step(ctx, () => {
        const adapter = ctx.adapter
        return !!adapter && searchLib.searchNextWith(adapter, ctx.editor)
    })

export const search_previous = (ctx: CommandContext): Outcome =>
    step(ctx, () => {
        const adapter = ctx.adapter
        return !!adapter && searchLib.searchPreviousWith(adapter, ctx.editor)
    })

export const search_word_forward = (ctx: CommandContext): Outcome =>
    step(ctx, () => {
        const adapter = ctx.adapter
        return !!adapter && searchLib.searchWordWith(
            adapter, ctx.editor, false)
    })

export const search_word_backward = (ctx: CommandContext): Outcome =>
    step(ctx, () => {
        const adapter = ctx.adapter
        return !!adapter && searchLib.searchWordWith(
            adapter, ctx.editor, true)
    })
