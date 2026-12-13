/** Pure snapshot/selection math for visual mode: no DOM, no live selection,
 * no key dispatch. The DOM-facing visual lanes in `visual.ts` consume these
 * functions and re-export them for the command surface. */
import { Snapshot } from "../surface/contract"
import { TextPair, lineStarts, visualLinePosition } from "../text"

/** A selection over a snapshot's text, anchor first and direction kept. */
export interface VisualSelection {
    anchor: number
    head: number
}

/** Extend a flat selection to `target`: the anchor stays, the focus moves. */
export function extendSelection(
    snap: Snapshot,
    target: number,
): VisualSelection {
    return { anchor: snap.selection.anchor, head: target }
}

/** Swap the active and fixed ends of a snapshot selection, keeping the
 * direction: the old caret becomes the anchor and vice versa. Both
 * substrates land this through `setSelection`; the flat driver round-trips
 * the offsets without a scan, the DOM driver through the same `editorText`
 * pass the pre-surface node swap implicitly avoided. Visual `o` is a rare
 * command, so that price is the honest one for a direction-preserving write
 * the contract can actually see. */
export function swappedSelection(snap: Snapshot): VisualSelection {
    const { anchor, head } = snap.selection
    return { anchor: head, head: anchor }
}

/** The range a quote/paren/bracket text object selects over a snapshot: the
 * found pair, narrowed to its contents or widened to its delimiters.
 * Shared by both substrates - the DOM surface's `text()` is the same
 * `editorText` concatenation the rich lane read directly. */
export function textObjectSelection(
    snap: Snapshot,
    find: (text: string, caret: number) => TextPair | null,
    around: boolean,
): VisualSelection | null {
    const pair = find(snap.text(), snap.selection.head)
    if (!pair) return null
    return around
        ? { anchor: pair[0], head: pair[1] + 1 }
        : { anchor: pair[0] + 1, head: pair[1] }
}

/** The flat visual motion target over a snapshot, or null when the motion
 * has no answer. Line moves keep the caret's column. */
export function visualMoveTarget(
    snap: Snapshot,
    direction: "forward" | "backward",
    unit: "character" | "line",
): number {
    const focus = snap.selection.head
    if (unit === "line")
        return visualLinePosition(snap.text(), focus, direction)
    return Math.max(0, Math.min(
        snap.text().length,
        focus + (direction === "forward" ? 1 : -1),
    ))
}

/** The flat bounds of a linewise selection: the first selected line's start
 * to the line after the last. With `includeNewline` false the last line's
 * newline stays out, as a characterwise conversion requires. */
export function lineSelectionSpan(
    snap: Snapshot,
    state: { anchor: number; focus: number; reversed?: boolean },
    includeNewline = true,
): { from: number; to: number; backward: boolean } | null {
    const text = snap.text()
    const starts = lineStarts(text)
    const bounds = lineSelectionBounds(state, starts.length)
    const start = starts[bounds.first]
    if (start === undefined) return null
    const next = starts[bounds.last + 1]
    const end = includeNewline || next === undefined
        ? (next ?? text.length)
        : next - 1
    const backward = state.focus < state.anchor ||
        (state.focus === state.anchor && !!state.reversed)
    return { from: start, to: end, backward }
}

/** The start of the focus line in a flat linewise selection. */
export function lineSelectionFocusStart(
    snap: Snapshot,
    state: { anchor: number; focus: number },
): number | null {
    const starts = lineStarts(snap.text())
    const bounds = lineSelectionBounds(state, starts.length)
    return starts[bounds.focus] ?? null
}

/** The range a visual `p`/`P` replaces over a snapshot: the character
 * selection itself, or the whole lines it touches for a linewise register.
 * `text` is the replacement that goes in. */
export function visualPutRange(
    snap: Snapshot,
    text: string,
    linewise: boolean,
): { from: number; to: number; text: string } | null {
    const value = snap.text()
    const start = Math.min(snap.selection.anchor, snap.selection.head)
    const end = Math.max(snap.selection.anchor, snap.selection.head)
    if (start === end) return null
    if (!linewise) return { from: start, to: end, text }
    const lineStart = value.lastIndexOf("\n", start - 1) + 1
    const last = Math.max(start, end - 1)
    const newline = value.indexOf("\n", last)
    return {
        from: lineStart,
        to: newline < 0 ? value.length : newline,
        text: text.replace(/\n$/, ""),
    }
}

/** The selected line indices in document order, clamped to the current
 * number of lines: first is the topmost, last the bottommost, anchor
 * and focus keep the selection's direction. */
export function lineSelectionBounds(
    state: { anchor: number; focus: number },
    count: number,
): { first: number; last: number; anchor: number; focus: number } {
    const top = Math.max(0, count - 1)
    const clamp = (index: number) => Math.max(0, Math.min(index, top))
    const anchor = clamp(state.anchor)
    const focus = clamp(state.focus)
    return { first: Math.min(anchor, focus), last: Math.max(anchor, focus), anchor, focus }
}

