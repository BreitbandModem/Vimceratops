/** Snapshot and restore an editor's selection around a host action.
 *
 * Text fields expose their own selection API; contenteditable editors use the
 * document selection. The snapshot keeps the anchor and focus ends separately
 * so a backward selection keeps its direction, as visual mode requires.
 */

import { isTextInput } from "./editor_utils"

import { isDomEditor } from "./vim/native_selection"
export type SelectionDirection = "forward" | "backward" | "none"

export interface TextSelectionSnapshot {
    kind: "text"
    start: number
    end: number
    direction: SelectionDirection
}

export interface RichSelectionSnapshot {
    kind: "rich"
    anchorNode: Node
    anchorOffset: number
    focusNode: Node
    focusOffset: number
}

export type SelectionSnapshot = TextSelectionSnapshot | RichSelectionSnapshot

function snapshotText(
    editor: HTMLInputElement | HTMLTextAreaElement,
): TextSelectionSnapshot | null {
    try {
        const start = editor.selectionStart
        const end = editor.selectionEnd
        if (start === null || end === null) return null
        return {
            kind: "text",
            start,
            end,
            direction: editor.selectionDirection ?? "none",
        }
    } catch (_) {
        // Some input types have no selection API.
        return null
    }
}

function snapshotRich(editor: HTMLElement): RichSelectionSnapshot | null {
    if (!isDomEditor(editor)) return null
    const selection = editor.ownerDocument.getSelection()
    const anchorNode = selection?.anchorNode
    const focusNode = selection?.focusNode
    if (!selection || !anchorNode || !focusNode) return null
    if (!editor.contains(anchorNode) || !editor.contains(focusNode)) return null
    return {
        kind: "rich",
        anchorNode,
        anchorOffset: selection.anchorOffset,
        focusNode,
        focusOffset: selection.focusOffset,
    }
}

export function snapshotSelection(
    editor: HTMLElement | null,
): SelectionSnapshot | null {
    if (!editor) return null
    if (isTextInput(editor)) return snapshotText(editor)
    return snapshotRich(editor)
}

export function focusEditor(editor: HTMLElement): void {
    try {
        editor.focus()
    } catch (_) {
        // A detached or non-focusable editor has nothing to restore.
    }
}

/** Focus and restore a snapshot. Returns false when the editor or the saved
 * selection nodes have been replaced, in which case the caller should not
 * pretend the old selection survived. */
export function restoreSelection(
    editor: HTMLElement,
    snapshot: SelectionSnapshot,
): boolean {
    if (!editor.isConnected) return false
    focusEditor(editor)

    if (snapshot.kind === "text") {
        if (!isTextInput(editor)) return false
        try {
            editor.setSelectionRange(
                snapshot.start,
                snapshot.end,
                snapshot.direction,
            )
            return true
        } catch (_) {
            return false
        }
    }

    if (!snapshot.anchorNode.isConnected || !snapshot.focusNode.isConnected)
        return false
    if (
        !editor.contains(snapshot.anchorNode) ||
        !editor.contains(snapshot.focusNode)
    )
        return false
    const selection = editor.ownerDocument.getSelection()
    if (!selection) return false
    try {
        selection.setBaseAndExtent(
            snapshot.anchorNode,
            snapshot.anchorOffset,
            snapshot.focusNode,
            snapshot.focusOffset,
        )
        return true
    } catch (_) {
        return false
    }
}
