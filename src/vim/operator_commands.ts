/** The pending d/c/y operator on the editor adapter.
 *
 * The pending operator itself is still one piece of state (`state.operator`).
 * Applying it is a Vim verb: select the motion or text object through the
 * adapter, then yank, delete or change the selection.
 */
import type { CommandContext, Outcome } from "./command"
import type { Motion, TextObject } from "../editor/contract"
import { state } from "../state"
import { cancelOperator, pendingOperator, startOperator } from "./operator_state"
import * as searchLib from "./search"
import { vimMotions } from "./text"

const OPERATOR_MOTIONS: Record<string, Motion> = {
    w: "forward_word",
    b: "backward_word",
    big_word: "big_word",
    backward_big_word: "backward_big_word",
    word_end: "word_end",
    big_word_end: "big_word_end",
    backward_word_end: "backward_word_end",
    backward_big_word_end: "backward_big_word_end",
    line_start: "line_start",
    line_first_nonblank: "line_first_nonblank",
    line_end: "line_end",
    matching_bracket: "matching_bracket",
    previous_paragraph: "previous_paragraph",
    next_paragraph: "next_paragraph",
    half_page_up: "half_page_up",
    half_page_down: "half_page_down",
    document_start: "document_start",
    document_end: "document_end",
}

const OPERATOR_OBJECTS: Record<string, [TextObject, boolean]> = {
    inside_word: ["word", false],
    around_word: ["word", true],
    inside_big_word: ["big_word", false],
    around_big_word: ["big_word", true],
    inside_paragraph: ["paragraph", false],
    around_paragraph: ["paragraph", true],
    inside_parens: ["parens", false],
    around_parens: ["parens", true],
    inside_brackets: ["brackets", false],
    around_brackets: ["brackets", true],
    inside_quotes: ["quotes", false],
    around_quotes: ["quotes", true],
    inside_single_quotes: ["single_quotes", false],
    around_single_quotes: ["single_quotes", true],
    inside_backticks: ["code_span", false],
    around_backticks: ["code_span", true],
}

const FAIL: Outcome = { ok: false, mode: "normal" }

export function operator_start(ctx: CommandContext): Outcome {
    const adapter = ctx.adapter
    const operator = ctx.args[0]
    if (!adapter || (operator !== "d" && operator !== "c" && operator !== "y"))
        return { ok: false }
    // A search leaves its match selected in normal mode. Vim has no such
    // selection, so arm the operator from the selection's start instead of
    // refusing: cgn must be able to change the search match that / selected.
    if (adapter.selectionShape() !== "none" &&
        !adapter.collapseSelection("start"))
        return { ok: false }
    startOperator(ctx.editor, operator, ctx.count)
    return { mode: "operator" }
}

async function finish(
    ctx: CommandContext,
    operator: "d" | "c" | "y",
    saved?: unknown,
): Promise<Outcome> {
    const adapter = ctx.adapter
    if (!adapter) return FAIL
    const text = adapter.selectionText()
    if (text === null) return FAIL
    if (operator === "y") {
        if (saved !== undefined) adapter.restoreSelection(saved)
        else adapter.collapseSelection("start")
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
    if (!result.ok) return FAIL
    return {
        register: { text, linewise: false },
        mode: operator === "c" ? "insert" : "normal",
    }
}

export async function operator_apply(ctx: CommandContext): Promise<Outcome> {
    const adapter = ctx.adapter
    const operator = pendingOperator(ctx.editor)
    if (!adapter || !operator) return FAIL
    const pendingCount = state.operator?.element === ctx.editor
        ? state.operator.count
        : 1
    const total = Math.max(1, pendingCount) * Math.max(1, ctx.count)
    const motion = ctx.args[0]
    cancelOperator(ctx.editor)

    if (motion === "line") {
        if (total > 1) {
            if (!adapter.selectLines(total, false)) return FAIL
            const text = adapter.selectionText()
            if (text === null) return FAIL
            if (operator === "y") {
                adapter.collapseSelection("start")
                return {
                    register: { text, linewise: true },
                    clipboard: true,
                    mode: "normal",
                }
            }
            const result = await adapter.deleteSelection(true)
            if (!result.ok) return FAIL
            return {
                register: { text, linewise: true },
                mode: operator === "c" ? "insert" : "normal",
            }
        }
        const text = adapter.caretLineText() + "\n"
        if (operator === "y")
            return {
                register: { text, linewise: true },
                clipboard: true,
                mode: "normal",
            }
        if (operator === "d") {
            const result = await adapter.deleteLine(1)
            if (!result.ok) return FAIL
            return { register: { text, linewise: true }, mode: "normal" }
        }
        const result = await adapter.clearLine()
        if (!result.ok) return FAIL
        return { register: { text, linewise: true }, mode: "insert" }
    }

    // dgg/dG are linewise, unlike the characterwise document edges.
    if (operator === "d" &&
        (motion === "document_start" || motion === "document_end")) {
        if (!adapter.selectLines(1, false)) return FAIL
        if (!adapter.move(motion, 1, true)) return FAIL
        const text = adapter.selectionText()
        if (text === null) return FAIL
        const result = await adapter.deleteSelection(true)
        if (!result.ok) return FAIL
        return { register: { text, linewise: true }, mode: "normal" }
    }

    const saved = operator === "y" ? adapter.saveSelection() : undefined
    if (motion === "search_match_forward" || motion === "search_match_backward") {
        const direction = motion === "search_match_backward"
            ? "backward"
            : "forward"
        if (!searchLib.searchMatchWith(
            adapter,
            ctx.editor,
            direction,
            total,
            false,
        ))
            return FAIL
        return finish(ctx, operator, saved)
    }
    const object = motion ? OPERATOR_OBJECTS[motion] : undefined
    if (object) {
        if (!adapter.selectObject(object[0], object[1])) return FAIL
        return finish(ctx, operator, saved)
    }

    // cw keeps the trailing whitespace out of the change; every other word
    // motion selects to the next word start.
    if (operator === "c" && motion === "w") {
        if (!adapter.selectObject("word", false, true)) return FAIL
        return finish(ctx, operator, saved)
    }

    const named = motion ? OPERATOR_MOTIONS[motion] : undefined
    if (!named && (!motion || !vimMotions.has(motion))) return FAIL
    if (!adapter.move(named ?? (motion as Motion), total, true)) return FAIL
    return finish(ctx, operator, saved)
}
