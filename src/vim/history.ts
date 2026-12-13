/** Native editor history commands for the opt-in Vim editor layer.
 * Re-exported by `editor.ts`. */

import { isTextInput } from "../editor_utils"
import { state } from "../state"
import {
    dispatchSyntheticKey,
    SyntheticKey,
} from "./dom/keys"
import { siteHistory } from "./sites/policies"
import { sessionFor } from "./editor_session"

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

/** The browser's own history chords. Pages with a model history (Quill,
 * Slate, ProseMirror) bind these keys; a plain contenteditable has no
 * handler, so the caller falls back to the native editing command. */
function historyChords(
    operation: "undo" | "redo",
): SyntheticKey[] {
    const mac = /Mac|iPhone|iPad|iPod/.test(
        typeof navigator === "undefined" ? "" : navigator.platform,
    )
    const mod = mac ? { metaKey: true } : { ctrlKey: true }
    if (operation === "undo") return [{ key: "z", ...mod }]
    // Ctrl+Shift+Z is the common web redo; Ctrl+Y is the Windows/Jira one.
    return [
        { key: "z", shiftKey: true, ...mod },
        { key: "y", ...mod },
    ]
}

/** Give a model-owned history the chord it already handles. Returns whether
 * the page took the key: a framework that owns history cancels it, while a
 * plain contenteditable leaves both the event and its DOM alone. */
function dispatchHistoryKey(
    e: HTMLElement,
    operation: "undo" | "redo",
): boolean {
    const html = e.innerHTML
    for (const chord of historyChords(operation)) {
        if (dispatchSyntheticKey(e, chord)) return true
        if (e.innerHTML !== html) return true
    }
    return false
}

function historyCommand(
    e: HTMLElement,
    operation: "undo" | "redo",
): boolean {
    if (!e) return false
    const site = siteHistory(e, operation)
    if (site !== null) {
        // A site hook may apply its history asynchronously, and may also
        // consume the native command itself (ProseMirror), so do not gate
        // the collapse on the result.
        guardRestoredSelection(e)
        return site
    }
    if (e !== e.ownerDocument.activeElement &&
        !e.contains(e.ownerDocument.activeElement) &&
        // Multi-root editors can record the focused leaf while the browser's
        // active element is its editable ancestor. The edit is still ours.
        !(e.ownerDocument.activeElement &&
            e.ownerDocument.activeElement.contains(e)))
        return false
    // A rich editor that owns its model history often rejects the native
    // command, especially redo after its own undo. Offer the key first;
    // only a page that does not handle it reaches the surface.
    if (isDomEditor(e) && dispatchHistoryKey(e, operation)) {
        guardRestoredSelection(e)
        return true
    }
    // The surface owns the terminal channel: execCommand for a flat field,
    // the session's undo manager for a model editor. Key-only mirror pages
    // (Docs) returned from their site hook above and never reach this.
    const surface = sessionFor(e).surface
    if (surface) {
        const changed = operation === "undo" ? surface.undo() : surface.redo()
        guardRestoredSelection(e)
        return changed
    }
    const changed = e.ownerDocument.execCommand(operation)
    guardRestoredSelection(e)
    return changed
}

/** Use the focused editor's native undo history. */
export function undo(e: HTMLElement): boolean {
    return historyCommand(e, "undo")
}

/** Reapply an edit from the focused editor's native undo history. */
export function redo(e: HTMLElement): boolean {
    return historyCommand(e, "redo")
}
