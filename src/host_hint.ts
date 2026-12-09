/** Run a Tridactyl hint from guest visual mode.
 *
 * The guest keeps its own mode and selection while Tridactyl owns the
 * keyboard. The editor stays focused so the live selection survives; every
 * key/focus/mouse handler in content.ts is suspended until this resolves.
 */

import { Mode } from "./state"
import {
    focusEditor,
    restoreSelection,
    snapshotSelection,
} from "./selection"
import {
    pingHost,
    requestHostHint,
} from "./host"
import {
    restoreLineSelection,
    snapshotLineSelection,
} from "./vim/visual"

export interface HostHintContext {
    editor: HTMLElement
    mode: Mode
    /** Set the content script's hostHint suspension flag. */
    setSuspended(suspended: boolean): void
    /** Restore the guest's own mode after the round trip. */
    setMode(mode: Mode): void
    /** Called once when the host is not available. */
    onUnavailable(): void
}

export async function runHostHint(context: HostHintContext): Promise<void> {
    const { editor, mode } = context
    const selection = snapshotSelection(editor)
    const line =
        mode === "visualline" ? snapshotLineSelection(editor) : null

    // Set before the first await: the key that started this command is
    // already consumed, and no later key may reach the editor or the guest
    // parser while Tridactyl starts its own hint mode.
    context.setSuspended(true)
    try {
        if (!(await pingHost())) {
            context.onUnavailable()
            return
        }
        await requestHostHint()
    } finally {
        if (editor.isConnected) {
            if (selection) restoreSelection(editor, selection)
            else focusEditor(editor)
            if (line) restoreLineSelection(editor, line)
            context.setMode(mode)
        }
        context.setSuspended(false)
    }
}
