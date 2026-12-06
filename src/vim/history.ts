/** Native editor history commands for the opt-in Vim editor layer.
 * Re-exported by `editor.ts`. */

import { siteHistory } from "./sites"

/** Use the focused editor's native undo history. */
export function undo(e: HTMLElement): boolean {
    if (!e) return false
    const site = siteHistory(e, "undo")
    if (site !== null) return site
    if (e !== e.ownerDocument.activeElement && !e.contains(e.ownerDocument.activeElement))
        return false
    return e.ownerDocument.execCommand("undo")
}

/** Reapply an edit from the focused editor's native undo history. */
export function redo(e: HTMLElement): boolean {
    if (!e) return false
    const site = siteHistory(e, "redo")
    if (site !== null) return site
    if (e !== e.ownerDocument.activeElement && !e.contains(e.ownerDocument.activeElement))
        return false
    return e.ownerDocument.execCommand("redo")
}
