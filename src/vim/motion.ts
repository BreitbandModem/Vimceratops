/** Normal-mode motions through the editor adapter. */

import type { Motion } from "../editor/contract"
import { CommandContext, Outcome, done } from "./command"
import { vimMotions } from "./text"

function move(ctx: CommandContext, motion: Motion): Outcome {
    const adapter = ctx.adapter
    if (!adapter) return done(false)
    return done(adapter.move(motion, ctx.count, false))
}

export function vim_motion(
    ctx: CommandContext,
    motion?: string,
): Outcome {
    const name = motion ?? ctx.args[0]
    if (!name || !vimMotions.has(name)) return done(false)
    return move(ctx, name as Motion)
}

/** Move one character to the right, as in Vim's `l`. */
export function vim_forward_char(ctx: CommandContext): Outcome {
    return move(ctx, "forward_char")
}

/** Move one character to the left, as in Vim's `h`. */
export function vim_backward_char(ctx: CommandContext): Outcome {
    return move(ctx, "backward_char")
}

/** Move to the next logical line at the same column, as in Vim's `j`. */
export function vim_next_line(ctx: CommandContext): Outcome {
    return move(ctx, "next_line")
}

/** Move to the previous logical line at the same column, as in Vim's `k`. */
export function vim_previous_line(ctx: CommandContext): Outcome {
    return move(ctx, "previous_line")
}

/** Move to the start of the next word, as in Vim's `w`. */
export function vim_forward_word(ctx: CommandContext): Outcome {
    return move(ctx, "forward_word")
}

/** Move to the start of this or the preceding word, as in Vim's `b`. */
export function vim_backward_word(ctx: CommandContext): Outcome {
    return move(ctx, "backward_word")
}
