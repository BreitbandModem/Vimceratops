/** Run a Tridactyl action from guest normal or visual mode.
 *
 * The guest keeps its own mode and selection while Tridactyl owns the
 * keyboard. The editor stays focused so the live selection survives; every
 * key/focus/mouse handler in content.ts is suspended until the action
 * resolves.
 */

import { Mode } from "./state"
import {
    focusEditor,
    restoreSelection,
    snapshotSelection,
} from "./selection"
import {
    restoreLineSelection,
    snapshotLineSelection,
} from "./vim/visual"

export interface HostActionContext {
    editor: HTMLElement
    mode: Mode
    /** Perform the host request. The action owns any availability check and
     * must not assume the editor still has focus. */
    run(): Promise<void>
    /** Set the content script's host-ownership suspension flag. */
    setSuspended(suspended: boolean): void
    /** Restore the guest's own mode after the round trip. */
    setMode(mode: Mode): void
}

export async function runHostAction(context: HostActionContext): Promise<void> {
    const { editor, mode } = context
    const selection = snapshotSelection(editor)
    const line =
        mode === "visualline" ? snapshotLineSelection(editor) : null

    // Set before the first await: the key that started this command is
    // already consumed, and no later key may reach the editor or the guest
    // parser while Tridactyl starts the action.
    context.setSuspended(true)
    try {
        await context.run()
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
