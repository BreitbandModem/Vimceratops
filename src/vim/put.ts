/** `o`/`O` and `p`/`P` through the editor adapter. The rich page recipes
 * themselves live in `editor/rich_dom.ts`. */

import { CommandContext, Outcome } from "./command"

/** o: open a line below through the editor adapter. */
export async function open_below(ctx: CommandContext): Promise<Outcome> {
    const adapter = ctx.adapter
    if (!adapter) return { ok: false }
    const result = await adapter.openLine("below")
    return result.ok ? { mode: "insert" } : { ok: false }
}

/** O: open a line above through the editor adapter. */
export async function open_above(ctx: CommandContext): Promise<Outcome> {
    const adapter = ctx.adapter
    if (!adapter) return { ok: false }
    const result = await adapter.openLine("above")
    return result.ok ? { mode: "insert" } : { ok: false }
}

/** p: put the unnamed register through the editor adapter. */
export async function put_after(ctx: CommandContext): Promise<Outcome> {
    const adapter = ctx.adapter
    const register = ctx.state.register
    if (!adapter || !register) return { ok: false }
    const result = await adapter.put(register.text, register.linewise, true)
    return { ok: result.ok }
}

/** P: put the unnamed register above the caret/line. */
export async function put_before(ctx: CommandContext): Promise<Outcome> {
    const adapter = ctx.adapter
    const register = ctx.state.register
    if (!adapter || !register) return { ok: false }
    const result = await adapter.put(register.text, register.linewise, false)
    return { ok: result.ok }
}
