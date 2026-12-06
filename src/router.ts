/** The guest command router.
 *
 * This is the POC's `content/vim.ts` proxy with Tridactyl's content state
 * and messaging removed: the unnamed register lives in the guest, site
 * fallbacks still call the extracted dispatcher, and every mode change goes
 * through setMode() so operator/char transient state is cleaned up.
 */

import { Mode, state } from "./state"
import { vimCommandMeta, vimCommands } from "./vim/commands"
import { cancelOperator } from "./vim/operator"
import { dispatchSiteKey, siteKeyOnly } from "./vim/sites"
import { getCurrentEditor } from "./target"
import * as ui from "./ui"
import { recordTestClip } from "./testhook"
import { openCommandline } from "./commandline"

export function setMode(next: Mode): void {
    if (state.mode === next) return
    const previous = state.mode
    if (previous === "operator" && next !== "char") {
        cancelOperator()
    }
    if (previous === "char") {
        try {
            vimCommands.char_cancel(undefined as any)
        } catch (_) {
            // The capture was already cancelled.
        }
        cancelOperator()
    }
    state.mode = next
    state.suffix = ""
    ui.render()
}

function yank(text: string, linewise: boolean): void {
    state.register = { text, linewise }
    recordTestClip(text)
    // The unnamed register is the source of truth for p/P. Keep the system
    // clipboard as a best-effort extra; a missing permission must not break
    // the edit.
    try {
        void navigator.clipboard?.writeText(text)
    } catch (_) {
        // Clipboard permissions are optional.
    }
}

/** Execute one `vim.*` command against the current editor and apply its
 * metadata, mirroring the POC's content proxy. */
export async function runCommand(
    command: string,
    args: any[] = [],
    count = 1,
): Promise<any> {
    const fn = (vimCommands as any)[command]
    if (typeof fn !== "function") {
        console.warn("[vimceratops] unknown command vim." + command)
        return null
    }
    const meta = vimCommandMeta[command] || {}
    const editor = getCurrentEditor()
    if (!editor) return null

    const editorArgs = meta.register
        ? state.register
            ? [state.register.text, state.register.linewise]
            : []
        : args

    let result: any
    try {
        result = await fn(editor, ...editorArgs)
    } catch (error) {
        console.error("[vimceratops] command failed: vim." + command, error)
        return null
    }

    // Key-only site fallback (Docs' accessibility surface, etc.).
    if (!result && meta.native && siteKeyOnly(editor)) {
        const native = typeof meta.native === "function"
            ? meta.native(...args)
            : meta.native
        if (native) {
            try {
                result = dispatchSiteKey(editor, native)
            } catch (error) {
                console.error("[vimceratops] site fallback failed", error)
            }
        }
    }

    const repeatable =
        count > 1 &&
        !meta.enter &&
        !meta.exit &&
        !meta.arms &&
        !meta.operator &&
        !meta.yank &&
        !meta.register
    if (result && repeatable) {
        for (let index = 1; index < count; index++) {
            try {
                result = await fn(editor, ...editorArgs)
            } catch (error) {
                console.error("[vimceratops] repeat failed", error)
                break
            }
            if (!result) break
        }
    }

    if (result && meta.enter) {
        setMode(meta.enter)
    } else if (result && meta.arms) {
        setMode("char")
    } else if (meta.operator) {
        if (result && typeof result === "object" && result.operator === "y") {
            yank(result.text, result.linewise)
            setMode("normal")
        } else {
            setMode(result === "c" ? "insert" : "normal")
        }
    } else if (meta.yank) {
        if (result !== null && result !== false)
            yank(String(result), meta.yank === "linewise")
        setMode(meta.exit || "normal")
    } else if (meta.exit) {
        setMode(meta.exit)
    }

    return result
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

    const [name, ...args] = trimmed.split(/\s+/)
    if (name === "mode") {
        setMode(args[0] as Mode)
        return
    }
    if (name === "prompt_search") {
        promptSearch(args[0] === "backward")
        return
    }
    if (name.startsWith("vim.")) {
        await runCommand(name.slice("vim.".length), args, count)
        return
    }
    console.warn("[vimceratops] unknown command string", trimmed)
}
