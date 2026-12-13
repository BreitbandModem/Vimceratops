/**
 * The command contract between the dispatch layer and the Vim commands.
 *
 * A command receives one context and returns an outcome. The context carries
 * the editor, its command-scoped session, the Vim state, the count and the
 * parsed arguments; the outcome carries whatever the command changed: a
 * register, a clipboard copy and a mode transition. Nothing else about a
 * command is declared in a side table.
 *
 * `session` is transitional. The adapter-v2 migration (Phase 3) replaces it
 * with `EditorAdapter`; until then the command wrappers still call the engine
 * functions in `vim/*`, which resolve their substrate through the session.
 */
import type { Mode, Register, VimState } from "../state"
import type { EditorAdapter } from "../editor/contract"
import type { EditorSession } from "./editor_session"

export interface CommandContext {
    readonly editor: HTMLElement
    /** The editor adapter for this dispatch. Null when the substrate cannot
     * be served; the command declines instead of guessing. */
    readonly adapter: EditorAdapter | null
    /** Transitional command-scoped surface/policy resolution for the command
     * families not yet migrated to `adapter`. */
    readonly session: EditorSession
    readonly state: VimState
    /** The count typed before the command, at least 1. */
    readonly count: number
    /** The command string's whitespace-separated arguments. */
    readonly args: readonly string[]
}

export interface Outcome {
    /** Text the command removed or yanked into the unnamed register. */
    register?: Register
    /** Copy the register to the system clipboard. Explicit yanks only. */
    clipboard?: boolean
    /** Mode to enter once the command has settled. */
    mode?: Mode
    /** false: the command declined. No register change; the mode, when one
     * is given, still applies (a failed visual edit leaves visual mode). */
    ok?: boolean
}

export type CommandResult = Outcome | void
export type CommandFn = (
    ctx: CommandContext,
) => CommandResult | Promise<CommandResult>

/** A command that did what Vim asks, without changing mode or register. */
export function done(ok = true): Outcome {
    return { ok }
}

/** An outcome with a mode, only when the command succeeded: the old
 * declarative `enter` metadata. */
export function entered(ok: boolean, mode: Mode): Outcome {
    return ok ? { mode } : { ok: false }
}

/** A delete/change result and its mode. The mode applies whether the engine
 * deleted anything or not, matching the old `delete` metadata. */
export async function deleted(
    result: Register | false | Promise<Register | false>,
    mode: Mode = "normal",
): Promise<Outcome> {
    const register = await result
    return register ? { register, mode } : { ok: false, mode }
}

/** Repeat a counted delete, accumulating every removed range into one
 * register, as the old router repetition did. */
export async function repeatedDelete(
    count: number,
    step: () => Register | false | Promise<Register | false>,
    mode: Mode = "normal",
): Promise<Outcome> {
    const first = await step()
    if (!first) return { ok: false, mode }
    let text = first.text
    let linewise = first.linewise
    for (let index = 1; index < Math.max(1, count); index++) {
        const next = await step()
        if (!next) break
        text += next.text
        linewise = linewise && next.linewise
    }
    return { register: { text, linewise }, mode }
}

/** An explicit yank: the register plus the clipboard copy. A null text means
 * the yank had nothing to select. */
export function yanked(
    text: string | null,
    linewise: boolean,
    mode: Mode = "normal",
): Outcome {
    return text === null
        ? { ok: false, mode }
        : { register: { text, linewise }, clipboard: true, mode }
}

/** The outcome of a d/c/y operator: its register, the clipboard for an
 * explicit y, and the mode Vim leaves behind. */
export function operatorResult(
    result:
        | { operator: "d" | "c" | "y"; text: string; linewise: boolean }
        | boolean
        | null
        | Promise<
            | { operator: "d" | "c" | "y"; text: string; linewise: boolean }
            | boolean
            | null
        >,
): Promise<Outcome> {
    return Promise.resolve(result).then(value => {
        if (value && typeof value === "object")
            return {
                register: { text: value.text, linewise: value.linewise },
                ...(value.operator === "y" ? { clipboard: true } : {}),
                mode: value.operator === "c" ? "insert" : "normal",
            }
        return { ok: value === true, mode: "normal" }
    })
}

/** Run `step` up to `count` times, stopping at the first failure. This is the
 * old router repetition, in the command that owns the count. */
export function repeat(count: number, step: () => unknown): boolean {
    let moved = false
    for (let index = 0; index < Math.max(1, count); index++) {
        if (!step()) break
        moved = true
    }
    return moved
}
