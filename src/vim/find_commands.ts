/** f/t/F/T, ; and , and r on the editor adapter.
 *
 * The one-key capture arms a mode; the captured character is then a Vim
 * find motion (or a replace), with the operator's inclusive/exclusive range
 * carried on the motion itself.
 */
import type { CommandContext, Outcome } from "./command"
import type { Motion } from "../editor/contract"
import { state } from "../state"
import { cancelOperator, pendingOperator } from "./operator_state"

type FindKind = "f" | "t" | "F" | "T"

function arm(ctx: CommandContext, kind: FindKind | "r"): Outcome {
    if (!ctx.adapter) return { ok: false, mode: "normal" }
    state.charCapture = kind
    return { mode: "char" }
}

export const vim_find = (ctx: CommandContext) => arm(ctx, "f")
export const vim_till = (ctx: CommandContext) => arm(ctx, "t")
export const vim_find_backward = (ctx: CommandContext) => arm(ctx, "F")
export const vim_till_backward = (ctx: CommandContext) => arm(ctx, "T")
export const vim_replace = (ctx: CommandContext) => arm(ctx, "r")

export async function vim_char_apply(ctx: CommandContext): Promise<Outcome> {
    const kind = state.charCapture
    state.charCapture = null
    const adapter = ctx.adapter
    const code = ctx.args[0]
    if (!adapter || code === undefined || !kind)
        return { ok: false, mode: "normal" }
    const char = String.fromCodePoint(Number(code))
    if (kind === "r") {
        const result = await adapter.replaceChar(char, 1)
        return { ok: result.ok, mode: "normal" }
    }
    const operator = pendingOperator(ctx.editor)
    const motion: Motion = {
        find: char,
        kind,
        repeat: false,
        operator: !!operator,
    }
    if (!operator) {
        const moved = adapter.move(motion, 1, false)
        if (!moved) return { ok: false, mode: "normal" }
        state.lastFind = { char, kind }
        return { ok: true, mode: "normal" }
    }
    const saved = operator === "y" ? adapter.saveSelection() : undefined
    const selected = adapter.move(motion, 1, true)
    if (!selected) {
        if (saved !== undefined) adapter.restoreSelection(saved)
        cancelOperator(ctx.editor)
        return { ok: false, mode: "normal" }
    }
    state.lastFind = { char, kind }
    const text = adapter.selectionText()
    if (text === null) {
        if (saved !== undefined) adapter.restoreSelection(saved)
        cancelOperator(ctx.editor)
        return { ok: false, mode: "normal" }
    }
    if (operator === "y") {
        if (saved !== undefined) adapter.restoreSelection(saved)
        else adapter.collapseSelection("start")
        cancelOperator(ctx.editor)
        return {
            register: { text, linewise: false },
            clipboard: true,
            mode: "normal",
        }
    }
    const result = await adapter.deleteSelection(
        false,
        operator === "c",
    )
    cancelOperator(ctx.editor)
    if (!result.ok) return { ok: false, mode: "normal" }
    return {
        register: { text, linewise: false },
        mode: operator === "c" ? "insert" : "normal",
    }
}

export function vim_char_cancel(): Outcome {
    state.charCapture = null
    cancelOperator()
    return { mode: "normal" }
}

const FLIP: Record<FindKind, FindKind> = {
    f: "F",
    t: "T",
    F: "f",
    T: "t",
}

function repeatFind(ctx: CommandContext, reverse: boolean): boolean {
    const adapter = ctx.adapter
    const find = state.lastFind
    if (!adapter || !find) return false
    const kind = reverse ? FLIP[find.kind] : find.kind
    return adapter.move(
        { find: find.char, kind, repeat: true },
        1,
        false,
    )
}

export const vim_find_repeat = (ctx: CommandContext): boolean =>
    repeatFind(ctx, false)
export const vim_find_repeat_reverse = (ctx: CommandContext): boolean =>
    repeatFind(ctx, true)
