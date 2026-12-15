/**
 * Pure text functions for editor commands: everything here operates on
 * plain strings and offsets with no DOM access, shared by the textarea and
 * rich-text command paths. Vim word classes treat whitespace and the
 * zero-width placeholder as separators (see dom for why).
 */

export type TextPair = [number, number]

export type VimMotion =
    | "line_start"
    | "line_first_nonblank"
    | "line_end"
    | "big_word"
    | "backward_big_word"
    | "word_end"
    | "big_word_end"
    | "backward_word_end"
    | "backward_big_word_end"
    | "matching_bracket"
    | "previous_paragraph"
    | "next_paragraph"
    | "document_start"
    | "document_end"
    | "half_page_up"
    | "half_page_down"

export const vimMotions = new Set<string>([
    "line_start",
    "line_first_nonblank",
    "line_end",
    "big_word",
    "backward_big_word",
    "word_end",
    "big_word_end",
    "backward_word_end",
    "backward_big_word_end",
    "matching_bracket",
    "previous_paragraph",
    "next_paragraph",
    "document_start",
    "document_end",
    "half_page_up",
    "half_page_down",
])

export function lineBounds(text: string, caret: number): [number, number] {
    const start = text.lastIndexOf("\n", Math.max(0, caret - 1)) + 1
    const newline = text.indexOf("\n", caret)
    return [start, newline < 0 ? text.length : newline]
}

/** The case-insensitive search match containing the insertion point
 * `caret`: a match covers [start, end), with start <= caret < end. A caret
 * at a match's end is after that match, not on it. */
export function searchMatchAt(
    text: string,
    query: string,
    caret: number,
): TextPair | null {
    if (!query) return null
    const lowerText = text.toLowerCase()
    const lowerQuery = query.toLowerCase()
    const aligned = lowerText.length === text.length &&
        lowerQuery.length === query.length
    const matchesAt = (index: number): boolean =>
        index + query.length <= text.length &&
        (aligned
            ? lowerText.startsWith(lowerQuery, index)
            : text.slice(index, index + query.length).toLowerCase() ===
                lowerQuery)
    const first = Math.max(0, caret - query.length + 1)
    for (let index = Math.min(caret, text.length - query.length);
        index >= first;
        index--)
        if (index >= 0 && matchesAt(index))
            return [index, index + query.length]
    return null
}

/** Case-insensitive `indexOf` that always returns an offset in `text`.
 * Lowercasing the whole string is the fast path; a few Unicode characters
 * change length when lowercased, so those fall back to comparing one
 * query-sized slice at a time. */
function searchIndexOf(text: string, query: string, from: number): number {
    const lowerText = text.toLowerCase()
    const lowerQuery = query.toLowerCase()
    if (lowerText.length === text.length && lowerQuery.length === query.length)
        return lowerText.indexOf(lowerQuery, from)
    for (let i = Math.max(0, from); i + query.length <= text.length; i++)
        if (text.slice(i, i + query.length).toLowerCase() === lowerQuery) return i
    return -1
}

/** Case-insensitive `lastIndexOf` counterpart to `searchIndexOf`. */
function searchLastIndexOf(text: string, query: string, from: number): number {
    const lowerText = text.toLowerCase()
    const lowerQuery = query.toLowerCase()
    if (lowerText.length === text.length && lowerQuery.length === query.length)
        return lowerText.lastIndexOf(lowerQuery, from)
    for (let i = Math.min(from, text.length - query.length); i >= 0; i--)
        if (text.slice(i, i + query.length).toLowerCase() === lowerQuery) return i
    return -1
}

/** The start of the next case-insensitive occurrence of a query, wrapping
 * around like Vim's wrapscan. Forward searches at or after `from`; backward
 * searches for the last occurrence that ends at or before `from`, so
 * the match the caret is inside or starts on is skipped. A backward
 * search from before the first possible end - `from` under a query's
 * length - has nothing behind it and wraps straight to the text's last
 * match instead of re-finding the one at 0. Misses return null. */
export function searchWrapIndex(
    text: string,
    query: string,
    from: number,
    backward: boolean,
): number | null {
    if (!query) return null
    if (backward) {
        if (from >= query.length) {
            const found = searchLastIndexOf(text, query, from - query.length)
            if (found >= 0) return found
        }
        const wrapped = searchLastIndexOf(text, query, text.length - query.length)
        return wrapped >= 0 ? wrapped : null
    }
    const found = searchIndexOf(text, query, from)
    if (found >= 0) return found
    const wrapped = searchIndexOf(text, query, 0)
    return wrapped >= 0 ? wrapped : null
}

/** Line end without editor-managed zero-width placeholders. */
export function visibleLineEnd(text: string, caret: number): number {
    let end = lineBounds(text, caret)[1]
    while (end > caret && text[end - 1] === "\u200b") end--
    return end
}

/** Vim f/t/F/T: the next or previous occurrence of a character on the
 * caret's logical line. t/T stop one short of it. A repeat (; or ,)
 * must move past the occurrence a t/T already sits next to, so its
 * search starts one further out. Misses - including F/T from before
 * the line's first character, with nothing at all behind the caret -
 * return null. */
export function vimFindTarget(
    text: string,
    caret: number,
    char: string,
    kind: "f" | "t" | "F" | "T",
    repeat = false,
): number | null {
    const [lineStart, lineEnd] = lineBounds(text, caret)
    if (kind === "f" || kind === "t") {
        const search = caret + (repeat && kind === "t" ? 2 : 1)
        const index = text.indexOf(char, search)
        if (index < 0 || index >= lineEnd) return null
        // t on an occurrence right after the caret stays put, as in Vim.
        return kind === "f" ? index : Math.max(caret, index - 1)
    }
    // A negative search position would make lastIndexOf clamp to 0 and
    // "find" the character under the caret itself.
    const search = caret - (repeat && kind === "T" ? 2 : 1)
    if (search < 0) return null
    const index = text.lastIndexOf(char, search)
    if (index < lineStart || index < 0) return null
    // T on an occurrence right before the caret stays put.
    return kind === "F" ? index : Math.min(caret, index + 1)
}

/** The range an operator applies to for an f/t/F/T target. Vim's f/F
 * include the found character, t/T stop before it; in this insertion point
 * model that means the target's neighbouring offset on the far side. A
 * target equal to the caret is a zero-width motion, which Vim aborts. */
export function findOperatorRange(
    caret: number,
    target: number,
    kind: "f" | "t" | "F" | "T",
): [number, number] | null {
    if (target === caret) return null
    return kind === "f" || kind === "t"
        ? [caret, target + 1]
        : [target, caret + 1]
}

export function firstNonBlank(text: string, start: number, end: number): number {
    while (start < end && (text[start] === " " || text[start] === "\t")) start++
    return start
}

export function vimWordRuns(text: string, start: number, end: number, big: boolean): TextPair[] {
    const kindOf = (char: string) => big ? (/\s/.test(char) ? 0 : 1) : vimWordClass(char)
    const runs: TextPair[] = []
    let position = start
    while (position < end) {
        if (kindOf(text[position]) === 0) {
            position++
            continue
        }
        const runStart = position
        const kind = kindOf(text[position])
        while (position < end && kindOf(text[position]) === kind) position++
        runs.push([runStart, position])
    }
    return runs
}

export function wordEndTarget(text: string, caret: number, big: boolean): number {
    let [lineStart, lineEnd] = lineBounds(text, caret)
    let search = caret
    while (true) {
        const run = vimWordRuns(text, lineStart, lineEnd, big)
            .find(([, end]) => end > search)
        if (run) return run[1]
        if (lineEnd >= text.length) return caret
        lineStart = lineEnd + 1
        const newline = text.indexOf("\n", lineStart)
        lineEnd = newline < 0 ? text.length : newline
        search = lineStart - 1
    }
}

export function backwardWordEndTarget(text: string, caret: number, big: boolean): number {
    let [lineStart, lineEnd] = lineBounds(text, caret)
    let search = caret
    while (true) {
        const previous = vimWordRuns(text, lineStart, lineEnd, big)
            .filter(([, end]) => end < search)
            .pop()
        if (previous) return previous[1]
        if (lineStart === 0) return lineStart
        lineEnd = lineStart - 1
        lineStart = text.lastIndexOf("\n", lineEnd - 1) + 1
        search = lineEnd + 1
    }
}

export function textLineSpans(text: string): TextPair[] {
    const spans: TextPair[] = []
    let start = 0
    while (start <= text.length) {
        const newline = text.indexOf("\n", start)
        const end = newline < 0 ? text.length : newline
        spans.push([start, end])
        if (newline < 0) break
        start = newline + 1
    }
    return spans
}

export function paragraphStarts(text: string): number[] {
    const starts = [0]
    const spans = textLineSpans(text)
    let previousBlank = false
    for (let i = 0; i < spans.length; i++) {
        const [start, end] = spans[i]
        const blank = !text.slice(start, end).trim()
        if (i > 0 && previousBlank && !blank) starts.push(start)
        previousBlank = blank
    }
    return starts
}

export function textParagraphTarget(text: string, caret: number, direction: "forward" | "backward"): number {
    const starts = paragraphStarts(text)
    const currentStart = starts.filter(start => start <= caret).pop() ?? 0
    if (direction === "forward")
        return starts.find(start => start > currentStart) ?? text.length
    if (caret > currentStart) return currentStart
    return starts.filter(start => start < currentStart).pop() ?? 0
}

/** Vim's ip/ap text-object range: the blank-line paragraph the caret is
 * in, as whole lines. ip excludes neighbouring blank lines; ap includes
 * the blank run after the paragraph, or the one before it at the end. */
export function paragraphBounds(
    text: string,
    caret: number,
    around: boolean,
    excludeTrailingNewline = false,
): TextPair | null {
    const spans = textLineSpans(text)
    const index = spans.findIndex(([start, end]) => caret >= start && caret <= end)
    if (index < 0) return null
    const blank = (i: number) => !text.slice(spans[i][0], spans[i][1]).trim()
    const kind = blank(index)
    let first = index
    let last = index
    while (first > 0 && blank(first - 1) === kind) first--
    while (last + 1 < spans.length && blank(last + 1) === kind) last++
    if (around) {
        if (kind) {
            // A blank run takes the paragraph after it, or before it at
            // the end of the text.
            if (last + 1 < spans.length && !blank(last + 1)) {
                last++
                while (last + 1 < spans.length && !blank(last + 1)) last++
            } else if (first > 0 && !blank(first - 1)) {
                first--
                while (first > 0 && !blank(first - 1)) first--
            }
        } else {
            // A paragraph takes the whole blank run after it, or before
            // it at the end of the text.
            if (last + 1 < spans.length) {
                while (last + 1 < spans.length && blank(last + 1)) last++
            } else {
                while (first > 0 && blank(first - 1)) first--
            }
        }
    }
    return [spans[first][0], excludeTrailingNewline
        ? spans[last][1]
        : last + 1 < spans.length ? spans[last + 1][0] : text.length]
}

export function lineMoveTarget(text: string, caret: number, delta: number): number {
    const spans = textLineSpans(text)
    const index = spans.findIndex(([start, end]) => caret >= start && caret <= end)
    const current = index < 0 ? 0 : index
    const column = caret - spans[current][0]
    const target = spans[Math.max(0, Math.min(spans.length - 1, current + delta))]
    return Math.min(target[0] + column, target[1])
}

export function lineStarts(text: string): number[] {
    const starts = [0]
    for (let i = 0; i < text.length; i++)
        if (text[i] === "\n") starts.push(i + 1)
    return starts
}

export function bracketTarget(text: string, caret: number): number | null {
    const brackets = "()[]{}"
    const [, lineEnd] = lineBounds(text, caret)
    let index = -1
    for (let i = caret; i < lineEnd; i++)
        if (brackets.includes(text[i])) {
            index = i
            break
        }
    // The browser caret is an insertion point between characters, so a
    // bracket right behind it belongs to the caret too. One right before
    // a bracket still wins, as an auto-paired () puts the caret between.
    if (index !== caret && caret > 0 && brackets.includes(text[caret - 1]))
        index = caret - 1
    if (index < 0) return null
    const char = text[index]
    const opens = "([{"
    const closes = ")]}"
    let match = -1
    if (opens.includes(char)) {
        const close = closes[opens.indexOf(char)]
        let depth = 0
        for (let i = index; i < text.length; i++) {
            if (text[i] === char) depth++
            else if (text[i] === close && --depth === 0) {
                match = i
                break
            }
        }
    } else {
        const open = opens[closes.indexOf(char)]
        let depth = 0
        for (let i = index; i >= 0; i--) {
            if (text[i] === char) depth++
            else if (text[i] === open && --depth === 0) {
                match = i
                break
            }
        }
    }
    if (match < 0) return null
    return match < caret ? match : match + 1
}

/** Textarea target for a motion of the Vim family. */
export function motionTarget(
    text: string,
    caret: number,
    motion: VimMotion | string,
): number | null {
    switch (motion) {
        case "line_start": {
            return lineBounds(text, caret)[0]
        }
        case "line_first_nonblank": {
            const [start, end] = lineBounds(text, caret)
            return firstNonBlank(text, start, end)
        }
        case "line_end":
            return visibleLineEnd(text, caret)
        case "big_word":
            return vimBigWordTarget(text, caret, "forward")
        case "backward_big_word":
            return vimBigWordTarget(text, caret, "backward")
        case "word_end":
            return wordEndTarget(text, caret, false)
        case "big_word_end":
            return wordEndTarget(text, caret, true)
        case "backward_word_end":
            return backwardWordEndTarget(text, caret, false)
        case "backward_big_word_end":
            return backwardWordEndTarget(text, caret, true)
        case "matching_bracket":
            return bracketTarget(text, caret)
        case "previous_paragraph":
            return textParagraphTarget(text, caret, "backward")
        case "next_paragraph":
            return textParagraphTarget(text, caret, "forward")
        case "document_start":
            return 0
        case "document_end":
            return text.length
        case "half_page_up":
            return lineMoveTarget(text, caret, -10)
        case "half_page_down":
            return lineMoveTarget(text, caret, 10)
        default:
            return null
    }
}

export function escapedAt(text: string, index: number): boolean {
    let slashes = 0
    for (let i = index - 1; i >= 0 && text[i] === "\\"; i--) slashes++
    return slashes % 2 !== 0
}

export function closestPair(text: string, caret: number, pairs: TextPair[]): TextPair | null {
    const enclosing = pairs
        .filter(([open, close]) => open <= caret && caret <= close + 1)
        .sort((a, b) => (a[1] - a[0]) - (b[1] - b[0]))[0]
    if (enclosing) return enclosing

    const [, lineEnd] = lineBounds(text, caret)
    return pairs
        .filter(([open]) => caret <= open && open < lineEnd)
        .sort((a, b) => a[0] - b[0])[0] || null
}

const quoteFamilies: Record<string, { ascii: string, curlyOpen?: string, curlyClose?: string }> = {
    "\"": { ascii: "\"", curlyOpen: "“", curlyClose: "”" },
    "'": { ascii: "'", curlyOpen: "‘", curlyClose: "’" },
    "`": { ascii: "`" },
}

export function quotePair(text: string, caret: number, quote = "\""): TextPair | null {
    const family = quoteFamilies[quote]
    if (!family) return null
    const pairs: Array<[number, number]> = []
    let ascii: number | null = null
    let curly: number | null = null
    for (let i = 0; i < text.length; i++) {
        const char = text[i]
        if (char !== family.ascii &&
            !(family.curlyOpen !== undefined && (char === family.curlyOpen || char === family.curlyClose)))
            continue
        if (escapedAt(text, i)) continue
        if (char === family.ascii) {
            if (ascii === null) ascii = i
            else {
                pairs.push([ascii, i])
                ascii = null
            }
        } else if (char === family.curlyOpen) {
            if (curly === null) curly = i
        } else if (curly !== null) {
            pairs.push([curly, i])
            curly = null
        } else {
            // A close-shaped quote with none open is a misdirected
            // opener: smart quotes guess direction, and a quote typed
            // after a word character becomes ”/’ - Jira turns i"abc"
            // into i”abc”, whose only pair starts at the ”.
            curly = i
        }
    }

    return closestPair(text, caret, pairs)
}

export function parenPair(text: string, caret: number): TextPair | null {
    return pairedTarget(text, caret, parenClosers)
}

const parenClosers: Record<string, string> = { ")": "(" }
const bracketClosers: Record<string, string> = { ")": "(", "}": "{", "]": "[" }

/** The nearest pair of the configured opener/closer kinds, nested by
 * kind. A closer that does not match the innermost opener pops it
 * without pairing, so malformed text pairs only what really matches. */
function pairedTarget(
    text: string,
    caret: number,
    closers: Record<string, string>,
): TextPair | null {
    const openers = new Set(Object.values(closers))
    const pairs: TextPair[] = []
    const openings: Array<{ char: string, index: number }> = []
    for (let i = 0; i < text.length; i++) {
        const char = text[i]
        if (openers.has(char)) {
            if (escapedAt(text, i)) continue
            openings.push({ char, index: i })
        } else if (closers[char] !== undefined) {
            if (escapedAt(text, i)) continue
            const open = openings.pop()
            if (open && open.char === closers[char]) pairs.push([open.index, i])
        }
    }
    return closestPair(text, caret, pairs)
}

/** The block object: the nearest pair of (), {} or [], nested by
 * type - a deliberate superset of Vim, whose ib/ab are aliases for
 * i(/a( only and whose braces are the separate iB/aB. */
export function bracketPair(text: string, caret: number): TextPair | null {
    return pairedTarget(text, caret, bracketClosers)
}

export function wordTextBounds(text: string, caret: number, around: boolean, big = false, selected = false): TextPair | null {
    const lineStart = text.lastIndexOf("\n", caret - 1) + 1
    const newline = text.indexOf("\n", caret)
    const lineEnd = newline < 0 ? text.length : newline
    const kindOf = (char: string) => big ? /\s/.test(char) ? 0 : 1 : vimWordClass(char)
    let position = selected && caret > lineStart &&
        (caret >= lineEnd || kindOf(text[caret]) === 0) &&
        kindOf(text[caret - 1]) !== 0 ? caret - 1 : caret
    while (position < lineEnd && kindOf(text[position]) === 0) position++
    if (position === lineEnd) {
        position = caret - 1
        while (position >= lineStart && kindOf(text[position]) === 0) position--
    }
    if (position < lineStart || position >= lineEnd) return null
    const kind = kindOf(text[position])
    let start = position
    let end = position + 1
    while (start > lineStart && kindOf(text[start - 1]) === kind) start--
    while (end < lineEnd && kindOf(text[end]) === kind) end++
    if (around) {
        const wordEnd = end
        while (end < lineEnd && (text[end] === " " || text[end] === "\t")) end++
        if (end === wordEnd)
            while (start > lineStart && (text[start - 1] === " " || text[start - 1] === "\t")) start--
    }
    return [start, end]
}

// Vim's lowercase word: letters/digits/underscore or a punctuation run.
// Zero-width placeholders that editors manage themselves (ProseMirror's
// Firefox hack after trailing hard breaks) act as separators: deleting them
// makes the editor's DOM diverge from its model.
export function vimWordClass(char: string): number {
    if (char === "\u200b" || /\s/.test(char)) return 0
    return /[\p{L}\p{M}\p{N}_]/u.test(char) ? 1 : 2
}

/** Vim W/B: a WORD is any whitespace-delimited run, punctuation included. */
export function vimBigWordTarget(
    text: string,
    start: number,
    direction: "forward" | "backward",
): number {
    if (direction === "backward") {
        let position = start - 1
        while (position >= 0 && vimWordClass(text[position]) === 0) position--
        if (position < 0) return start
        while (position > 0 && vimWordClass(text[position - 1]) !== 0) position--
        return position
    }
    let position = start
    while (position < text.length && vimWordClass(text[position]) !== 0) position++
    while (position < text.length && vimWordClass(text[position]) === 0) position++
    return position
}

export function vimWordTarget(text: string, start: number, direction: "forward" | "backward"): number {
    if (direction === "backward") {
        let position = start - 1
        while (position >= 0 && vimWordClass(text[position]) === 0) position--
        if (position < 0) return start
        const kind = vimWordClass(text[position])
        while (position > 0 && vimWordClass(text[position - 1]) === kind) position--
        return position
    }
    let position = start
    if (position < text.length) {
        const kind = vimWordClass(text[position])
        while (
            kind !== 0 &&
            position < text.length &&
            vimWordClass(text[position]) === kind
        )
            position++
    }
    while (position < text.length && vimWordClass(text[position]) === 0)
        position++
    return position
}

/** First word start of a block, for w crossing into it. */
export function firstWordStart(text: string): number {
    let position = 0
    while (position < text.length && vimWordClass(text[position]) === 0) position++
    return position
}

export function changeWordTarget(text: string, start: number): number {
    let end = vimWordTarget(text, start, "forward")
    if (start >= text.length || vimWordClass(text[start]) === 0) return end
    while (end > start && vimWordClass(text[end - 1]) === 0) end--
    return end
}

export function visualLinePosition(text: string, focus: number, direction: "forward" | "backward"): number {
    const lineStart = text.lastIndexOf("\n", focus - 1) + 1
    const column = focus - lineStart
    if (direction === "backward") {
        if (lineStart === 0) return focus
        const previousEnd = lineStart - 1
        const previousStart = text.lastIndexOf("\n", previousEnd - 1) + 1
        return Math.min(previousEnd, previousStart + column)
    }
    const lineEnd = text.indexOf("\n", focus)
    if (lineEnd < 0) return focus
    const nextStart = lineEnd + 1
    const nextEnd = text.indexOf("\n", nextStart)
    return Math.min(nextEnd < 0 ? text.length : nextEnd, nextStart + column)
}
