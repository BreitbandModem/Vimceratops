/** Native editor history commands for the opt-in Vim editor layer.
 * Re-exported by `editor.ts`. */

import { isTextInput } from "../editor_utils"
import { state } from "../state"
import { siteHistory } from "./sites"

/** Firefox restores the selection that existed just before an undone edit:
 * our deletes select their range first, so undo comes back with the
 * restored text selected. In normal mode that is not a Vim selection, and
 * the next d would start an operator on it. Collapse to the range start,
 * which is where Vim leaves the cursor after undoing a delete. */
function collapseRestoredSelection(e: HTMLElement): void {
    if (isTextInput(e)) {
        try {
            const start = e.selectionStart
            const end = e.selectionEnd
            if (start !== null && end !== null && start !== end)
                e.setSelectionRange(start, start)
        } catch (_) {
            // Some input types have no selection API.
        }
        return
    }
    if (!e.isContentEditable) return
    const selection = e.ownerDocument.getSelection()
    if (!selection || selection.isCollapsed || !selection.rangeCount) return
    const range = selection.getRangeAt(0)
    if (!e.contains(range.startContainer) || !e.contains(range.endContainer))
        return
    selection.collapse(range.startContainer, range.startOffset)
}

/** Use the focused editor's native undo history. */
export function undo(e: HTMLElement): boolean {
    if (!e) return false
    const site = siteHistory(e, "undo")
    if (site !== null) return site
    if (e !== e.ownerDocument.activeElement && !e.contains(e.ownerDocument.activeElement))
        return false
    const changed = e.ownerDocument.execCommand("undo")
    if (changed && state.mode === "normal") collapseRestoredSelection(e)
    return changed
}

/** Reapply an edit from the focused editor's native undo history. */
export function redo(e: HTMLElement): boolean {
    if (!e) return false
    const site = siteHistory(e, "redo")
    if (site !== null) return site
    if (e !== e.ownerDocument.activeElement && !e.contains(e.ownerDocument.activeElement))
        return false
    const changed = e.ownerDocument.execCommand("redo")
    if (changed && state.mode === "normal") collapseRestoredSelection(e)
    return changed
}
