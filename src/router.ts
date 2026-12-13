/** The guest command router.
 *
 * This is the POC's `content/vim.ts` proxy with Tridactyl's content state
 * and messaging removed: the unnamed register lives in the guest, site
 * fallbacks still call the extracted dispatcher, and every mode change goes
 * through setMode() so operator/char transient state is cleaned up.
 */

import { Mode, Register, state } from "./state"
import {
    CommandMeta,
    vimCommandMeta,
    vimCommands,
} from "./vim/commands"
import { cancelOperator, EditorOutcome } from "./vim/operator"
import { getCurrentEditor } from "./target"
import {
    beginEditorSession,
    endEditorSession,
    EditorSession,
} from "./vim/editor_session"
import * as ui from "./ui"
import { recordTestClip } from "./testhook"
import { openCommandline } from "./commandline"

/** What one vim command may return after its async work settles. */
export type CommandResult =
    | boolean
    | string
    | null
    | undefined
    | Register
    | EditorOutcome

/** A command implementation as the router invokes it. The registry keeps
 * per-command argument signatures; the router only needs the common call
 * shape and the awaited result type. */
type CommandFn = (
    editor: HTMLElement,
    ...args: unknown[]
) => CommandResult | Promise<CommandResult>

/** The router's side-effect surface. Keeping clipboard, UI and test-hook
 * writes behind this adapter means the dispatch pipeline can be unit-tested
 * without touching browser APIs or the badge. */
export interface RouterEffects {
    render(): void
    recordClip(text: string): void
    copy(text: string): void
}

const defaultEffects: RouterEffects = {
    render: () => ui.render(),
    recordClip: text => recordTestClip(text),
    copy: text => {
        try {
            void navigator.clipboard?.writeText(text)
        } catch (_) {
            // Clipboard permissions are optional.
        }
    },
}

let effects: RouterEffects = defaultEffects

/** Replace the effect adapter for tests or a future host integration. */
export function setRouterEffects(next: RouterEffects | null): void {
    effects = next ?? defaultEffects
}

/** A Tridactyl external binding requested by a guest keymap. Wired in by
 * content.ts, which owns the keyboard-suspension flag and the key/focus
 * listeners. Router tests can leave it unset. */
type HostBindingHandler = (context: string, key: string) => Promise<void>
let hostBindingHandler: HostBindingHandler | null = null

export function setHostBindingHandler(
    handler: HostBindingHandler | null,
): void {
    hostBindingHandler = handler
}

async function runHostBinding(context: string, key: string): Promise<void> {
    if (!hostBindingHandler) {
        console.warn("[vimceratops] Tridactyl host bindings are unavailable")
        return
    }
    await hostBindingHandler(context, key)
}

export function setMode(next: Mode): void {
    if (state.mode === next) return
    const previous = state.mode
    if (previous === "operator" && next !== "char") {
        cancelOperator()
    }
    if (previous === "char") {
        try {
            vimCommands.char_cancel()
        } catch (_) {
            // The capture was already cancelled.
        }
        cancelOperator()
    }
    state.mode = next
    state.suffix = ""
    effects.render()
}

function yank(text: string, linewise: boolean, copyToClipboard = true): void {
    state.register = { text, linewise }
    effects.recordClip(text)
    // The unnamed register is the source of truth for p/P. Explicit yanks
    // also copy: the system clipboard is a best-effort extra, and a missing
    // permission must not break the edit. Deletes and changes stay
    // register-only, as in Vim without clipboard=unnamed.
    if (copyToClipboard) effects.copy(text)
}

/** Execute one `vim.*` command against the current editor and apply its
 * metadata, mirroring the POC's content proxy. The dispatch is bracketed by
 * one editor session so every command in a repeat shares one surface/policy
 * resolution. */
export async function runCommand(
    command: string,
    args: string[] = [],
    count = 1,
): Promise<CommandResult> {
    const editor = getCurrentEditor()
    if (!editor) return null
    const session = beginEditorSession(editor)
    try {
        return await runCommandInSession(session, command, args, count)
    } finally {
        endEditorSession(editor, session)
    }
}

async function runCommandInSession(
    session: EditorSession,
    command: string,
    args: string[],
    count: number,
): Promise<CommandResult> {
    const editor = session.element
    const fn = (vimCommands as Record<string, CommandFn>)[command]
    if (typeof fn !== "function") {
        console.warn("[vimceratops] unknown command vim." + command)
        return null
    }
    const meta = vimCommandMeta[command] || {}

    const editorArgs: unknown[] = meta.register
        ? state.register
            ? [state.register.text, state.register.linewise]
            : []
        : meta.count ? [...args, count] : args

    let result: CommandResult = null
    try {
        result = await fn(editor, ...editorArgs)
    } catch (error) {
        console.error("[vimceratops] command failed: vim." + command, error)
        return null
    }

    // Key-recipe fallback for key-owned surfaces: Docs' accessibility
    // mirror is the sole member since Ace's model driver took over its
    // writes. The recipes come from the policy's keys and the generic
    // semantic-key table. The session owns the key-only decision.
    if (!result && meta.native) {
        const native = typeof meta.native === "function"
            ? meta.native(...args)
            : meta.native
        if (native) {
            try {
                result = session.nativeKey(native)
            } catch (error) {
                console.error("[vimceratops] site fallback failed", error)
            }
        }
    }

    result = await repeatCommand(fn, editor, editorArgs, count, meta, result)
    applyCommandMeta(result, meta)
    return result
}

/** Repeat a counted command and accumulate the register text it removes.
 * Single-step commands keep their own count handling via `CommandMeta.count`. */
async function repeatCommand(
    fn: CommandFn,
    editor: HTMLElement,
    editorArgs: unknown[],
    count: number,
    meta: CommandMeta,
    first: CommandResult,
): Promise<CommandResult> {
    const repeatable =
        count > 1 &&
        !!first &&
        !meta.enter &&
        !meta.exit &&
        !meta.arms &&
        !meta.operator &&
        !meta.yank &&
        !meta.register &&
        !meta.count
    if (!repeatable) return first

    let result: CommandResult = first
    // Deletes and changes yank every removed range: a count such as 3x or 3dd
    // stores all of it in one register write, not just the last.
    let accumulated: Register | null =
        meta.delete && typeof result === "object"
            ? { text: result.text, linewise: result.linewise }
            : null
    for (let index = 1; index < count; index++) {
        try {
            result = await fn(editor, ...editorArgs)
        } catch (error) {
            console.error("[vimceratops] repeat failed", error)
            break
        }
        if (!result) break
        if (accumulated && typeof result === "object") {
            accumulated.text += result.text
            accumulated.linewise = accumulated.linewise && result.linewise
        }
    }
    return accumulated ?? result
}

/** Apply the declarative mode/register metadata to a settled command result. */
function applyCommandMeta(result: CommandResult, meta: CommandMeta): void {
    if (result && meta.enter) {
        setMode(meta.enter)
    } else if (result && meta.arms) {
        setMode("char")
    } else if (meta.operator) {
        const outcome = result && typeof result === "object" && "operator" in result
            ? result
            : null
        if (outcome) {
            yank(outcome.text, outcome.linewise, outcome.operator === "y")
            setMode(outcome.operator === "c" ? "insert" : "normal")
        } else {
            setMode(result === "c" ? "insert" : "normal")
        }
    } else if (meta.yank) {
        if (result !== null && result !== false)
            yank(String(result), meta.yank === "linewise")
        setMode(meta.exit || "normal")
    } else if (meta.delete) {
        if (result && typeof result === "object")
            yank(result.text, result.linewise, false)
        setMode(meta.exit || "normal")
    } else if (meta.exit) {
        setMode(meta.exit)
    }
}

function promptSearch(backward: boolean): void {
    const editor = getCurrentEditor()
    const selection = editor?.ownerDocument.getSelection()
    const range = selection?.rangeCount ? selection.getRangeAt(0).cloneRange() : null
    const restoreEditor = () => {
        if (editor) editor.focus()
        if (range && selection) {
            try {
                selection.setBaseAndExtent(
                    range.startContainer,
                    range.startOffset,
                    range.endContainer,
                    range.endOffset,
                )
            } catch (_) {
                // The editor re-rendered while the prompt was open.
            }
        }
    }
    openCommandline(
        backward ? "?" : "/",
        query => {
            restoreEditor()
            if (!query) return
            void runCommand(backward ? "search_backward" : "search", [query])
        },
        restoreEditor,
    )
}

/** Split one command string into its name and whitespace-separated args. */
function parseExstr(trimmed: string): { name: string; args: string[] } | null {
    const [name, ...args] = trimmed.split(/\s+/)
    return name ? { name, args } : null
}

/** Run a map command string: "vim.some_command arg", "mode normal" or a
 * "composite a ; b" sequence. */
export async function dispatchExstr(exstr: string, count = 1): Promise<void> {
    const trimmed = exstr.trim()
    if (!trimmed) return

    if (trimmed.startsWith("composite ")) {
        const parts = trimmed
            .slice("composite ".length)
            .split(";")
            .map(part => part.trim())
            .filter(Boolean)
        for (const part of parts) await dispatchExstr(part, 1)
        return
    }

    const parsed = parseExstr(trimmed)
    if (!parsed) return
    const { name, args } = parsed
    if (name === "mode") {
        setMode(args[0] as Mode)
        return
    }
    if (name === "prompt_search") {
        promptSearch(args[0] === "backward")
        return
    }
    if (name === "tridactyl.runbinding") {
        const [context, key] = args
        if (!context || !key) {
            console.warn(
                "[vimceratops] tridactyl.runbinding needs a context and a key",
            )
            return
        }
        await runHostBinding(context, key)
        return
    }
    if (name.startsWith("vim.")) {
        await runCommand(name.slice("vim.".length), args, count)
        return
    }
    console.warn("[vimceratops] unknown command string", trimmed)
}
