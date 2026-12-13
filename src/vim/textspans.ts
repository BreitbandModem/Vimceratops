/**
 * Shared span math for flat substrates: the logical line containing an
 * offset, and the document's logical line spans. Both the flat driver and
 * the in-memory fake read through here, so the spec and the driver cannot
 * drift on what "block" and "line" mean.
 *
 * Offsets are UTF-16 code units, as everywhere in the surface contract.
 */
import { BlockView, LineSpan, Offset } from "./snapshot"

/** The logical line containing `offset`. A block is one logical line on a
 * flat surface; `to` excludes the hard break, as in LineSpan. The block id is
 * the line's start offset: the token every string-backed substrate can pass
 * back to `setCaretInBlock`. The DOM driver supplies its block element
 * instead. */
export function blockAt(text: string, offset: Offset): BlockView {
    const head = Math.max(0, Math.min(offset, text.length))
    const from = head === 0 ? 0 : text.lastIndexOf("\n", head - 1) + 1
    const newline = text.indexOf("\n", head)
    const to = newline < 0 ? text.length : newline
    return { id: from, text: text.slice(from, to), caret: head - from, from, to }
}

/** Split on "\n" exactly. `next` is the offset just after the line's break,
 * so adjacent lines meet there and the final line ends at the text length. */
export function lineSpans(text: string): LineSpan[] {
    const spans: LineSpan[] = []
    let from = 0
    for (;;) {
        const newline = text.indexOf("\n", from)
        if (newline < 0) {
            spans.push({ from, to: text.length, next: text.length })
            return spans
        }
        spans.push({ from, to: newline, next: newline + 1 })
        from = newline + 1
    }
}
