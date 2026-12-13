/**
 * The recorded DOM-native lane: commands that operate on a live DOM
 * selection, block-local structure or a linewise render instead of a
 * snapshot-shaped surface. This is deliberately one named predicate, so the
 * boundary is visible and `isContentEditable` does not spread through command
 * modules.
 *
 * Generic commands should use `EditorSession.kind` instead. Only the
 * boundary modules (visual, operator, indent, soft_line, history, reveal) and
 * the integration layer use this predicate.
 */
export function isDomEditor(element: HTMLElement | null | undefined): boolean {
    return !!element?.isContentEditable
}
