/** `u` and `<C-r>` through the editor adapter. */

import type { CommandContext, Outcome } from "./command"
import * as history from "./history"

async function run(
    ctx: CommandContext,
    operation: "undo" | "redo",
): Promise<Outcome> {
    const adapter = ctx.adapter
    if (!adapter) return { ok: false }
    let ok = false
    for (let index = 0; index < Math.max(1, ctx.count); index++) {
        if (!await history.historyWith(adapter, ctx.editor, operation))
            break
        ok = true
    }
    return { ok }
}

export const undo = (ctx: CommandContext): Promise<Outcome> =>
    run(ctx, "undo")
export const redo = (ctx: CommandContext): Promise<Outcome> =>
    run(ctx, "redo")
