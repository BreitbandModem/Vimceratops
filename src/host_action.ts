/** Run a Tridactyl action from a guest normal, visual or visual-line mode.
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
import { pageTookOver, visibleDialogs } from "./target"
import { adapterFor } from "./editor/resolve"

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
    /** The page replaced the source editor while the action ran, so the guest
     * must leave the stale active state instead of restoring into it. */
    onEditorLost?(): void
    /** The action opened a modal or moved the caret into another editable.
     * The page owns the keyboard now, so the guest must stand down instead of
     * restoring focus into the source editor. */
    onPageTookOver?(): void
}

export async function runHostAction(context: HostActionContext): Promise<void> {
    const { editor, mode } = context
    const selection = snapshotSelection(editor)
    const adapter = adapterFor(editor)
    const line = mode === "visualline"
        ? adapter?.saveSelection() ?? null
        : null
    const dialogs = visibleDialogs(editor.ownerDocument)

    // Set before the first await: the key that started this command is
    // already consumed, and no later key may reach the editor or the guest
    // parser while Tridactyl starts the action.
    context.setSuspended(true)
    try {
        await context.run()
    } finally {
        if (!editor.isConnected) {
            // The page re-rendered the editor away. Focusout was suppressed
            // while the host owned the keyboard, so nothing else will clear
            // the stale active state.
            context.onEditorLost?.()
        } else if (pageTookOver(editor, dialogs)) {
            // A hint can open a modal (Slack's "Add link") that moves focus
            // into its own field. Restoring the composer would steal the
            // caret back, so leave the page's focus alone; the guest
            // reactivates in insert mode when the composer is focused again.
            context.onPageTookOver?.()
        } else {
            if (selection) restoreSelection(editor, selection)
            else focusEditor(editor)
            if (line) adapter?.restoreSelection(line)
            context.setMode(mode)
        }
        context.setSuspended(false)
    }
}
