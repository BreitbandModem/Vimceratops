/**
 * Executable spec for the flat read path, run against FakeSurface. These are
 * the semantics M3 reuses for the DOM lane: motions, the f/t/F/T family and
 * search are pure functions of a snapshot, so the engine's arithmetic is
 * pinned here before it is ever re-plumbed onto another substrate.
 */
import { Snapshot } from "../src/vim/surface/contract"
import { FakeSurface } from "../src/vim/surface/testing/fake"
import {
    charOffset,
    lineOffset,
    motionOffset,
    wordStartOffset,
} from "../src/vim/motion"
import { findOffset, findOperatorRange } from "../src/vim/find"
import { searchMatch, wordUnderCaretText } from "../src/vim/search"

function snap(
    text: string,
    selection: { anchor: number; head?: number },
): Snapshot {
    return new FakeSurface({ text, selection }).snapshot()
}

const MULTI = "ab\ncdef\ngh"

describe("motionOffset", () => {
    test("line and document motions land on the flat text", () => {
        const at = (caret: number): Snapshot => snap(MULTI, { anchor: caret })
        expect(motionOffset(at(5), "line_start")).toBe(3)
        expect(motionOffset(at(5), "line_end")).toBe(7)
        expect(motionOffset(at(0), "line_end")).toBe(2)
        expect(motionOffset(at(5), "document_start")).toBe(0)
        expect(motionOffset(at(5), "document_end")).toBe(10)
        expect(motionOffset(at(5), "nope")).toBeNull()
    })

    test("first-nonblank skips only leading blanks", () => {
        const text = "  ab\n c"
        expect(motionOffset(snap(text, { anchor: 3 }), "line_first_nonblank"))
            .toBe(2)
        expect(motionOffset(snap(text, { anchor: 6 }), "line_first_nonblank"))
            .toBe(6)
    })

    test("word and big-word edges cross lines", () => {
        const at = (caret: number): Snapshot => snap(MULTI, { anchor: caret })
        expect(motionOffset(at(0), "big_word")).toBe(3)
        expect(motionOffset(at(3), "big_word")).toBe(8)
        expect(motionOffset(at(8), "backward_big_word")).toBe(3)
        expect(motionOffset(at(0), "word_end")).toBe(2)
        expect(motionOffset(at(2), "word_end")).toBe(7)
        expect(motionOffset(at(8), "backward_word_end")).toBe(7)
    })

    test("matching bracket reports the far edge as an insertion point", () => {
        expect(motionOffset(snap("a(b)c", { anchor: 0 }), "matching_bracket"))
            .toBe(4)
        expect(motionOffset(snap("abc", { anchor: 0 }), "matching_bracket"))
            .toBeNull()
    })
})

describe("wordStartOffset", () => {
    test("w stops at whitespace runs and punctuation-run starts", () => {
        const w = (text: string, caret: number): number =>
            wordStartOffset(snap(text, { anchor: caret }), "forward")

        expect(w(MULTI, 0)).toBe(3)
        expect(w(MULTI, 1)).toBe(3)
        expect(w(MULTI, 2)).toBe(3)
        expect(w(MULTI, 5)).toBe(8)
        expect(w(MULTI, 8)).toBe(10)
        expect(w("foo.bar baz", 0)).toBe(3)
        expect(w("foo.bar baz", 3)).toBe(4)
        expect(w("foo.bar baz", 4)).toBe(8)
    })

    test("b walks back over the same word classes", () => {
        const b = (text: string, caret: number): number =>
            wordStartOffset(snap(text, { anchor: caret }), "backward")

        expect(b(MULTI, 8)).toBe(3)
        expect(b(MULTI, 4)).toBe(3)
        expect(b(MULTI, 3)).toBe(0)
        expect(b("foo.bar baz", 8)).toBe(4)
        expect(b("foo.bar baz", 4)).toBe(3)
        expect(b("foo.bar baz", 3)).toBe(0)
    })
})

describe("charOffset", () => {
    test("steps one code unit and clamps at both edges", () => {
        expect(charOffset(snap("ab", { anchor: 0 }), "backward")).toBe(0)
        expect(charOffset(snap("ab", { anchor: 0 }), "forward")).toBe(1)
        expect(charOffset(snap("ab", { anchor: 1 }), "forward")).toBe(2)
        expect(charOffset(snap("ab", { anchor: 2 }), "forward")).toBe(2)
    })
})

describe("lineOffset", () => {
    const text = MULTI
    const j = (caret: number): number =>
        lineOffset(snap(text, { anchor: caret }), "forward")
    const k = (caret: number): number =>
        lineOffset(snap(text, { anchor: caret }), "backward")

    test("j keeps the column and clamps to a shorter next line", () => {
        expect(j(0)).toBe(3)
        expect(j(1)).toBe(4)
        expect(j(2)).toBe(5)
        expect(j(3)).toBe(8)
        expect(j(5)).toBe(10)
        expect(j(10)).toBe(10)
    })

    test("j clamps at the next line's start when the column overruns", () => {
        const short = "abcdef\nx\nghij"
        expect(lineOffset(snap(short, { anchor: 4 }), "forward")).toBe(8)
        expect(lineOffset(snap(short, { anchor: 0 }), "forward")).toBe(7)
    })

    test("k mirrors the column arithmetic", () => {
        expect(k(10)).toBe(5)
        expect(k(8)).toBe(3)
        expect(k(4)).toBe(1)
        expect(k(3)).toBe(0)
        expect(k(0)).toBe(0)
    })

    test("lineOffset is a no-op at the first/last line edges", () => {
        expect(lineOffset(snap("abc", { anchor: 1 }), "forward")).toBe(1)
        expect(lineOffset(snap("abc", { anchor: 1 }), "backward")).toBe(1)
    })
})

describe("findOffset", () => {
    const text = "aXbXc"
    const f = (caret: number, char: string, kind: "f" | "t" | "F" | "T", repeat = false) =>
        findOffset(snap(text, { anchor: caret }), char, kind, repeat)

    test("f and F find the neighbouring occurrence on the line", () => {
        expect(f(0, "X", "f")).toBe(1)
        expect(f(1, "X", "f")).toBe(3)
        expect(f(0, "c", "f")).toBe(4)
        expect(f(4, "X", "F")).toBe(3)
        expect(f(3, "X", "F")).toBe(1)
        expect(f(0, "X", "F")).toBeNull()
        expect(f(0, "z", "f")).toBeNull()
    })

    test("t and T stop before the character, including next to the caret", () => {
        expect(f(0, "X", "t")).toBe(0)
        expect(f(2, "X", "t")).toBe(2)
        expect(f(0, "c", "t")).toBe(3)
        expect(f(4, "X", "T")).toBe(4)
        expect(f(2, "X", "T")).toBe(2)
        expect(f(0, "X", "T")).toBeNull()
    })

    test("repeat moves past a t/T the caret already sits beside", () => {
        expect(f(0, "X", "t", true)).toBe(2)
        expect(f(2, "X", "t", true)).toBeNull()
        expect(f(4, "X", "T", true)).toBe(2)
        expect(f(4, "X", "F", true)).toBe(3)
        expect(f(0, "X", "f", true)).toBe(1)
    })
})

describe("findOperatorRange", () => {
    test("f/t take the target's far edge; F/T take the caret's", () => {
        expect(findOperatorRange(0, 1, "f")).toEqual([0, 2])
        expect(findOperatorRange(0, 1, "t")).toEqual([0, 2])
        expect(findOperatorRange(4, 3, "F")).toEqual([3, 5])
        expect(findOperatorRange(4, 3, "T")).toEqual([3, 5])
    })

    test("a zero-width target aborts, as Vim does", () => {
        expect(findOperatorRange(2, 2, "f")).toBeNull()
        expect(findOperatorRange(4, 4, "T")).toBeNull()
    })
})

describe("searchMatch", () => {
    const text = "beta beta beta"
    const search = (
        selection: { anchor: number; head?: number },
        backward: boolean,
        query = "beta",
    ): number | null =>
        searchMatch(snap(text, selection), query, backward)

    test("forward starts past a collapsed caret", () => {
        expect(search({ anchor: 0 }, false)).toBe(5)
        expect(search({ anchor: 5 }, false)).toBe(10)
        expect(search({ anchor: 10 }, false)).toBe(0)
        expect(search({ anchor: 1 }, false)).toBe(5)
    })

    test("forward from a selection starts at its upper end", () => {
        expect(search({ anchor: 0, head: 4 }, false)).toBe(5)
        expect(search({ anchor: 4, head: 0 }, false)).toBe(5)
        expect(search({ anchor: 5, head: 9 }, false)).toBe(10)
    })

    test("backward starts at the lower end, skipping the match under it", () => {
        expect(search({ anchor: 10 }, true)).toBe(5)
        expect(search({ anchor: 5 }, true)).toBe(0)
        expect(search({ anchor: 0 }, true)).toBe(10)
        expect(search({ anchor: 5, head: 9 }, true)).toBe(0)
        expect(search({ anchor: 9, head: 5 }, true)).toBe(0)
    })

    test("a missing query or match reports null", () => {
        expect(search({ anchor: 0 }, false, "zzz")).toBeNull()
        expect(search({ anchor: 0 }, true, "zzz")).toBeNull()
        expect(search({ anchor: 0 }, false, "")).toBeNull()
    })
})

describe("wordUnderCaretText", () => {
    const text = "foo.bar baz"

    test("reads the word at the selection start", () => {
        expect(wordUnderCaretText(snap(text, { anchor: 0 }))).toBe("foo")
        expect(wordUnderCaretText(snap(text, { anchor: 4 }))).toBe("bar")
        expect(wordUnderCaretText(snap(text, { anchor: 3 }))).toBe(".")
        expect(wordUnderCaretText(snap(text, { anchor: 8 }))).toBe("baz")
    })

    test("a caret on whitespace takes the following word", () => {
        expect(wordUnderCaretText(snap(text, { anchor: 7 }))).toBe("baz")
    })

    test("a backward selection still reads from its lower end", () => {
        expect(wordUnderCaretText(snap(text, { anchor: 6, head: 4 })))
            .toBe("bar")
    })
})
