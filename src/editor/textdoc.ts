/**
 * Pure line-table math for adapter implementations: the logical document is a
 * list of lines; offsets are UTF-16 code units over `lines.join("\n")`.
 *
 * This is the one place the new editor layer defines what a line is. The
 * adapters build their lines from a value, an editor session or a block model;
 * they share this conversion and the engine's pure algorithms (`vim/text.ts`)
 * over it.
 */
import type { Point } from "./contract"

/** The whole-document text: no trailing separator. */
export function documentText(lines: readonly string[]): string {
    return lines.join("\n")
}

/** The start offset of every line. */
export function lineStarts(lines: readonly string[]): number[] {
    const starts: number[] = []
    let offset = 0
    for (const line of lines) {
        starts.push(offset)
        offset += line.length + 1
    }
    return starts
}

export function clampPoint(lines: readonly string[], point: Point): Point {
    if (!lines.length) return { line: 0, column: 0 }
    const line = Math.max(0, Math.min(point.line, lines.length - 1))
    const column = Math.max(0, Math.min(point.column, lines[line].length))
    return { line, column }
}

export function offsetAt(
    lines: readonly string[],
    starts: readonly number[],
    point: Point,
): number {
    const at = clampPoint(lines, point)
    return (starts[at.line] ?? 0) + at.column
}

export function pointAt(
    lines: readonly string[],
    starts: readonly number[],
    offset: number,
): Point {
    if (!lines.length) return { line: 0, column: 0 }
    const text = lines.join("\n")
    const clamped = Math.max(0, Math.min(offset, text.length))
    let line = 0
    while (line + 1 < starts.length && starts[line + 1] <= clamped) line++
    return {
        line,
        column: Math.max(0, Math.min(clamped - starts[line], lines[line].length)),
    }
}

/** The text between two points, half-open. Spans may cross lines. */
export function spanText(
    lines: readonly string[],
    starts: readonly number[],
    from: Point,
    to: Point,
): string {
    const text = lines.join("\n")
    return text.slice(
        offsetAt(lines, starts, from),
        offsetAt(lines, starts, to),
    )
}

/** Order two points without normalising them. */
export function ordered(
    a: Point,
    b: Point,
): { first: Point; last: Point; backward: boolean } {
    const backward = a.line > b.line || (a.line === b.line && a.column > b.column)
    return backward
        ? { first: b, last: a, backward }
        : { first: a, last: b, backward }
}
