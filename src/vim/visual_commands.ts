/** Visual mode on the editor adapter.
 *
 * Every command here is a Vim verb: extend the selection, select an object,
 * swap ends, convert between char and line, delete/yank/change the selection
 * or put the register over it. The adapter decides whether that is a textarea
 * range, a block-model selection, an Ace range or a Docs key recipe.
 */
import type { CommandContext, Outcome } from "./command"
import { done, entered, yanked } from "./command"
import type { Motion, TextObject } from "../editor/contract"
import { vimMotions } from "./text"

function move(ctx: CommandContext, motion: Motion): Outcome {
    const adapter = ctx.adapter
    if (!adapter) return done(false)
    return done(adapter.move(motion, ctx.count, true))
}

function select(ctx: CommandContext, object: TextObject, around: boolean): Outcome {
    const adapter = ctx.adapter
    if (!adapter) return done(false)
    return done(adapter.selectObject(object, around))
}

async function removeSelection(
    ctx: CommandContext,
    linewise: boolean,
    mode: "normal" | "insert",
): Promise<Outcome> {
    const adapter = ctx.adapter
    if (!adapter || adapter.selectionShape() === "none")
        return { ok: false, mode }
    const text = adapter.selectionText() ?? ""
    const result = await adapter.deleteSelection(
        linewise,
        mode === "insert",
    )
    if (!result.ok) return { ok: false, mode }
    return { register: { text, linewise }, mode }
}

// ------------------------------------------------------ character motions

export const visual_motion = (ctx: CommandContext): Outcome => {
    const name = ctx.args[0]
    if (!name || !vimMotions.has(name)) return done(false)
    return move(ctx, name as Motion)
}

export const visual_forward_char = (ctx: CommandContext): Outcome =>
    move(ctx, "forward_char")
export const visual_backward_char = (ctx: CommandContext): Outcome =>
    move(ctx, "backward_char")
export const visual_next_line = (ctx: CommandContext): Outcome =>
    move(ctx, "next_line")
export const visual_previous_line = (ctx: CommandContext): Outcome =>
    move(ctx, "previous_line")
export const visual_swap_ends = (ctx: CommandContext): Outcome => {
    const adapter = ctx.adapter
    return done(!!adapter && adapter.swapSelectionEnds())
}

export const visual_forward_word = (ctx: CommandContext): Outcome =>
    move(ctx, "forward_word")
export const visual_backward_word = (ctx: CommandContext): Outcome =>
    move(ctx, "backward_word")

// ---------------------------------------------------------- text objects

export const visual_inside_quotes = (ctx: CommandContext) =>
    select(ctx, "quotes", false)
export const visual_around_quotes = (ctx: CommandContext) =>
    select(ctx, "quotes", true)
export const visual_inside_parens = (ctx: CommandContext) =>
    select(ctx, "parens", false)
export const visual_around_parens = (ctx: CommandContext) =>
    select(ctx, "parens", true)
export const visual_inside_single_quotes = (ctx: CommandContext) =>
    select(ctx, "single_quotes", false)
export const visual_around_single_quotes = (ctx: CommandContext) =>
    select(ctx, "single_quotes", true)
export const visual_inside_backticks = (ctx: CommandContext) =>
    select(ctx, "code_span", false)
export const visual_around_backticks = (ctx: CommandContext) =>
    select(ctx, "code_span", true)
export const visual_inside_brackets = (ctx: CommandContext) =>
    select(ctx, "brackets", false)
export const visual_around_brackets = (ctx: CommandContext) =>
    select(ctx, "brackets", true)
export const visual_inside_word = (ctx: CommandContext) =>
    select(ctx, "word", false)
export const visual_around_word = (ctx: CommandContext) =>
    select(ctx, "word", true)
export const visual_inside_big_word = (ctx: CommandContext) =>
    select(ctx, "big_word", false)
export const visual_around_big_word = (ctx: CommandContext) =>
    select(ctx, "big_word", true)
export const visual_inside_paragraph = (ctx: CommandContext) =>
    select(ctx, "paragraph", false)
export const visual_around_paragraph = (ctx: CommandContext) =>
    select(ctx, "paragraph", true)

// ------------------------------------------------------------ line mode

export const visual_line_start = (ctx: CommandContext): Outcome => {
    const adapter = ctx.adapter
    return entered(!!adapter && adapter.selectLines(1, false), "visualline")
}

export const visual_line_next = (ctx: CommandContext): Outcome =>
    move(ctx, "next_line")
export const visual_line_previous = (ctx: CommandContext): Outcome =>
    move(ctx, "previous_line")

export const visual_line_motion = (ctx: CommandContext): Outcome => {
    const name = ctx.args[0]
    if (name !== "document_start" && name !== "document_end")
        return done(false)
    return move(ctx, name)
}

export const visual_line_swap_ends = (ctx: CommandContext): Outcome => {
    const adapter = ctx.adapter
    return done(!!adapter && adapter.swapSelectionEnds())
}

export const visual_line_to_char = (ctx: CommandContext): Outcome => {
    const adapter = ctx.adapter
    return entered(!!adapter && adapter.convertSelection("char"), "visual")
}

// -------------------------------------------------------------- edits

export const visual_delete = (ctx: CommandContext): Promise<Outcome> =>
    removeSelection(ctx, false, "normal")
export const visual_line_delete = (ctx: CommandContext): Promise<Outcome> =>
    removeSelection(ctx, true, "normal")
export const visual_change = (ctx: CommandContext): Promise<Outcome> =>
    removeSelection(ctx, false, "insert")

export const visual_line_change = async (
    ctx: CommandContext,
): Promise<Outcome> => {
    const adapter = ctx.adapter
    if (!adapter || adapter.selectionShape() !== "line")
        return { ok: false, mode: "insert" }
    const text = adapter.selectionText() ?? ""
    const lines = text.replace(/\n$/, "").split("\n").length
    if (adapter.capabilities.blocks) {
        if (lines > 1)
            // A block editor cannot keep an insert target across removed
            // blocks.
            return { ok: false, mode: "insert" }
        // One block survives: empty its text so insert mode has a place.
        const result = await adapter.clearLine()
        if (!result.ok) return { ok: false, mode: "insert" }
        return { register: { text, linewise: true }, mode: "insert" }
    }
    // A flat line selection includes its newline; delete the whole line(s)
    // so the inserted text does not leave a blank line behind.
    const result = await adapter.deleteSelection(true)
    if (!result.ok) return { ok: false, mode: "insert" }
    return { register: { text, linewise: true }, mode: "insert" }
}

export const visual_yank = (ctx: CommandContext): Outcome => {
    const adapter = ctx.adapter
    if (!adapter) return { ok: false, mode: "normal" }
    const text = adapter.selectionText()
    if (text === null) return { ok: false, mode: "normal" }
    adapter.collapseSelection("start")
    return yanked(text, false)
}

export const visual_line_yank = (ctx: CommandContext): Outcome => {
    const adapter = ctx.adapter
    if (!adapter) return { ok: false, mode: "normal" }
    const text = adapter.selectionText()
    if (text === null) return { ok: false, mode: "normal" }
    adapter.collapseSelection("start")
    return yanked(text, true)
}

export const visual_deselect = (ctx: CommandContext): Outcome => {
    const adapter = ctx.adapter
    return done(!!adapter && adapter.collapseSelection("focus"))
}

export const visual_line_deselect = (ctx: CommandContext): Outcome => {
    const adapter = ctx.adapter
    return done(!!adapter && adapter.collapseSelection("focus"))
}

async function putRegister(ctx: CommandContext): Promise<Outcome> {
    const adapter = ctx.adapter
    const register = ctx.state.register
    if (!adapter || !register) return { ok: false, mode: "normal" }
    const result = await adapter.replaceSelection(
        register.text,
        register.linewise,
    )
    return { ok: result.ok, mode: "normal" }
}

export const visual_put = putRegister
export const visual_line_put = putRegister
