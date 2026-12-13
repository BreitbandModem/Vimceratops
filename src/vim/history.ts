/** Native editor history commands for the opt-in Vim editor layer.
 * Re-exported by `editor.ts`. */

import { isTextInput } from "../editor_utils"
import { state } from "../state"
import { adapterFor } from "../editor/resolve"
import type { EditorAdapter } from "../editor/contract"
import { isDomEditor } from "./native_selection"
/** How long an undo/redo may take to publish its restored selection on a
 * page that owns its own history. A trusted key or click ends the wait
 * earlier: from then on the page's caret belongs to the user, not to us. */
const RESTORED_SELECTION_WINDOW_MS = 1000

let collapseTimer: ReturnType<typeof setTimeout> | undefined
let collapseDoc: Document | null = null
let collapseEditor: HTMLElement | null = null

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
    if (!isDomEditor(e)) return
    const selection = e.ownerDocument.getSelection()
    if (!selection || selection.isCollapsed || !selection.rangeCount) return
    const range = selection.getRangeAt(0)
    // Notion can restore a range across blocks: the caret still belongs at
    // the range start even when its end lies outside this editing leaf.
    if (!e.contains(range.startContainer)) return
    selection.collapse(range.startContainer, range.startOffset)
}

function stopRestoredSelectionGuard(): void {
    if (collapseTimer !== undefined) {
        clearTimeout(collapseTimer)
        collapseTimer = undefined
    }
    if (collapseDoc) {
        collapseDoc.removeEventListener(
            "selectionchange", onRestoredSelectionChange)
        collapseDoc.removeEventListener("keydown", onGuardTakeover, true)
        collapseDoc.removeEventListener("mousedown", onGuardTakeover, true)
    }
    collapseDoc = null
    collapseEditor = null
}

/** A real key or click means the user has taken the caret back; page-owned
 * history may restore its selection without any synthetic input of its own. */
function onGuardTakeover(event: Event): void {
    if (event.isTrusted) stopRestoredSelectionGuard()
}

function onRestoredSelectionChange(): void {
    if (!collapseEditor || state.mode !== "normal" ||
        !collapseEditor.isConnected) {
        stopRestoredSelectionGuard()
        return
    }
    collapseRestoredSelection(collapseEditor)
}

/** Collapse a range that undo/redo restored, waiting briefly for pages such
 * as Notion and Docs that apply their history on a later task. Only a plain
 * normal-mode caret is ours to enforce: visual/insert selections are the
 * user's. */
function guardRestoredSelection(e: HTMLElement): void {
    if (state.mode !== "normal" || !e.isConnected) return
    stopRestoredSelectionGuard()
    // Synchronous history (native fields, ProseMirror) is already done.
    collapseRestoredSelection(e)
    collapseEditor = e
    collapseDoc = e.ownerDocument
    collapseDoc.addEventListener("selectionchange", onRestoredSelectionChange)
    collapseDoc.addEventListener("keydown", onGuardTakeover, true)
    collapseDoc.addEventListener("mousedown", onGuardTakeover, true)
    collapseTimer = setTimeout(
        stopRestoredSelectionGuard, RESTORED_SELECTION_WINDOW_MS)
}

export async function historyWith(
    adapter: EditorAdapter,
    e: HTMLElement,
    operation: "undo" | "redo",
): Promise<boolean> {
    if (!e) return false
    const active = e.ownerDocument.activeElement
    if (e !== active &&
        !e.contains(active) &&
        // Multi-root editors can record the focused leaf while the browser's
        // active element is its editable ancestor. The edit is still ours.
        !(active && active.contains(e)))
        return false
    const changed = operation === "undo"
        ? await adapter.undo()
        : await adapter.redo()
    guardRestoredSelection(e)
    return changed
}

async function historyCommand(
    e: HTMLElement,
    operation: "undo" | "redo",
): Promise<boolean> {
    const adapter = adapterFor(e)
    return adapter ? historyWith(adapter, e, operation) : false
}

/** Use the focused editor's native undo history. */
export function undo(e: HTMLElement): boolean | Promise<boolean> {
    return historyCommand(e, "undo")
}

/** Reapply an edit from the focused editor's native undo history. */
export function redo(e: HTMLElement): boolean | Promise<boolean> {
    return historyCommand(e, "redo")
}
