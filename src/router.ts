/** The guest command router.
 *
 * This is the POC's `content/vim.ts` proxy with Tridactyl's content state
 * and messaging removed: the unnamed register lives in the guest, site
 * fallbacks still call the extracted dispatcher, and every mode change goes
 * through setMode() so operator/char transient state is cleaned up.
 */

import { Mode, state } from "./state"
import { nativeFallbacks, vimCommands } from "./vim/commands"
import { CommandContext, CommandResult } from "./vim/command"
import { getCurrentEditor } from "./target"
import { adapterFor } from "./editor/resolve"
import { beginEditorSession, endEditorSession } from "./vim/editor_session"
import * as ui from "./ui"
import { recordTestClip } from "./testhook"
import { openCommandline } from "./commandline"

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
    // Leaving operator mode cancels the pending operator (unless the next
    // mode is the char capture of an f/t motion, i.e. dfx). Leaving char mode
    // cancels the capture and any operator the capture belonged to.
    if (previous === "operator" && next !== "char") state.operator = null
    if (previous === "char") {
        state.charCapture = null
        state.operator = null
    }
    state.mode = next
    state.suffix = ""
    effects.render()
}

/** Execute one `vim.*` command against the current editor. The dispatch is
 * bracketed by one editor session so every command in a repeat shares one
 * surface/policy resolution, and the command's outcome is applied here. */
export async function runCommand(
    command: string,
    args: string[] = [],
    count = 1,
): Promise<CommandResult> {
    const editor = getCurrentEditor()
    if (!editor) return undefined
    const session = beginEditorSession(editor)
    try {
        const ctx: CommandContext = {
            editor,
            adapter: adapterFor(editor),
            session,
            state,
            count: Math.max(1, Math.floor(count || 1)),
            args,
        }
        return await runCommandInContext(ctx, command)
    } finally {
        endEditorSession(editor, session)
    }
}

async function runCommandInContext(
    ctx: CommandContext,
    command: string,
): Promise<CommandResult> {
    const fn = vimCommands[command]
    if (typeof fn !== "function") {
        console.warn("[vimceratops] unknown command vim." + command)
        return undefined
    }

    let outcome: CommandResult
    try {
        outcome = await fn(ctx)
    } catch (error) {
        console.error("[vimceratops] command failed: vim." + command, error)
        return undefined
    }

    // The key-only lane. Docs' accessibility mirror has no DOM path, so a
    // command that declined falls back to the page's own key recipe. The
    // session owns the key-only decision; the adapter-v2 mirror takes this
    // over in Phase 3.
    if (outcome && outcome.ok === false) {
        const fallback = nativeFallbacks[command]
        if (fallback) {
            const native = typeof fallback === "function"
                ? fallback(ctx.args)
                : fallback
            if (native) {
                try {
                    if (ctx.session.nativeKey(native)) outcome = { ok: true }
                } catch (error) {
                    console.error("[vimceratops] site fallback failed", error)
                }
            }
        }
    }

    applyOutcome(outcome)
    return outcome
}

/** Apply a command's in-band outcome: the register, the clipboard and the
 * mode transition. A declined command keeps its register, but a mode it
 * names still applies: a failed visual edit leaves visual mode. */
function applyOutcome(outcome: CommandResult): void {
    if (!outcome) return
    if (outcome.ok !== false && outcome.register) {
        state.register = outcome.register
        effects.recordClip(outcome.register.text)
        // The unnamed register is the source of truth for p/P. Explicit yanks
        // also copy: the system clipboard is a best-effort extra, and a missing
        // permission must not break the edit. Deletes and changes stay
        // register-only, as in Vim without clipboard=unnamed.
        if (outcome.clipboard) effects.copy(outcome.register.text)
    }
    if (outcome.mode) setMode(outcome.mode)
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
