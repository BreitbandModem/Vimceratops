import {
    bracketPair,
    bracketTarget,
    changeWordTarget,
    lineBounds,
    lineMoveTarget,
    parenPair,
    quotePair,
    searchMatchAt,
    searchWrapIndex,
    textParagraphTarget,
    visibleLineEnd,
    vimBigWordTarget,
    vimFindTarget,
    wordTextBounds,
} from "../src/vim/text"

describe("lineBounds", () => {
    test("returns the logical line around the caret", () => {
        expect(lineBounds("alpha beta", 3)).toEqual([0, 10])
        expect(lineBounds("ab\ncd", 1)).toEqual([0, 2])
        expect(lineBounds("ab\ncd", 3)).toEqual([3, 5])
        expect(lineBounds("ab\ncd", 5)).toEqual([3, 5])
    })

    test("a caret on the newline belongs to the line before it", () => {
        expect(lineBounds("ab\ncd", 2)).toEqual([0, 2])
    })

    test("an empty text has one empty line", () => {
        expect(lineBounds("", 0)).toEqual([0, 0])
    })
})

describe("visibleLineEnd", () => {
    test("hides editor placeholders at the end of the line", () => {
        expect(visibleLineEnd("ab\u200b\u200b", 0)).toBe(2)
        expect(visibleLineEnd("alpha beta", 0)).toBe(10)
    })
})

describe("wordTextBounds", () => {
    test("selects the word around the caret", () => {
        expect(wordTextBounds("alpha beta", 2, false)).toEqual([0, 5])
    })

    test("around includes the whitespace after the word", () => {
        expect(wordTextBounds("alpha beta", 2, true)).toEqual([0, 6])
    })

    test("big words run through punctuation", () => {
        expect(wordTextBounds("a-b c", 1, false, true)).toEqual([0, 3])
    })

    test("a caret in whitespace takes the next word", () => {
        expect(wordTextBounds("alpha beta", 5, false)).toEqual([6, 10])
    })

    test("a selected ending word stays with the word before the caret", () => {
        expect(wordTextBounds("alpha beta", 5, false, false, true)).toEqual([
            0, 5,
        ])
    })

    test("a caret at the line end stays on the last word", () => {
        expect(wordTextBounds("alpha", 5, false)).toEqual([0, 5])
    })
})

describe("vimBigWordTarget", () => {
    const text = "alpha beta.gamma delta"

    test("W treats punctuation as part of the WORD", () => {
        expect(vimBigWordTarget(text, 0, "forward")).toBe(6)
        expect(vimBigWordTarget(text, 6, "forward")).toBe(17)
    })

    test("B walks to the start of the previous WORD", () => {
        expect(vimBigWordTarget(text, 17, "backward")).toBe(6)
        expect(vimBigWordTarget(text, 8, "backward")).toBe(6)
    })

    test("W from whitespace lands on the next WORD", () => {
        expect(vimBigWordTarget(text, 5, "forward")).toBe(6)
        expect(vimBigWordTarget(text, text.length, "forward"))
            .toBe(text.length)
    })
})

describe("changeWordTarget", () => {
    test("cw stops before the trailing whitespace", () => {
        expect(changeWordTarget("alpha beta", 0)).toBe(5)
    })

    test("cw from whitespace takes the next word", () => {
        expect(changeWordTarget("alpha beta", 5)).toBe(6)
    })

    test("cw at the end changes nothing", () => {
        expect(changeWordTarget("alpha", 5)).toBe(5)
    })
})

describe("textParagraphTarget", () => {
    const text = "one\n\ntwo\n\nthree"

    test("} walks forward over blank-line paragraphs", () => {
        expect(textParagraphTarget(text, 0, "forward")).toBe(5)
        expect(textParagraphTarget(text, 5, "forward")).toBe(10)
        expect(textParagraphTarget(text, 10, "forward")).toBe(text.length)
    })

    test("{ walks back, and again from the paragraph start", () => {
        expect(textParagraphTarget(text, 7, "backward")).toBe(5)
        expect(textParagraphTarget(text, 5, "backward")).toBe(0)
        expect(textParagraphTarget(text, 0, "backward")).toBe(0)
    })
})

describe("lineMoveTarget", () => {
    const text = "one\ntwo\nthree"

    test("moves by whole lines, keeping the column", () => {
        expect(lineMoveTarget(text, 5, 1)).toBe(9)
        expect(lineMoveTarget(text, 5, -1)).toBe(1)
    })

    test("clamps at the first and last line", () => {
        expect(lineMoveTarget(text, 5, 10)).toBe(9)
        expect(lineMoveTarget(text, 5, -10)).toBe(1)
    })
})

describe("bracketTarget", () => {
    const text = "a (b (c) d) e"

    test("% finds the matching bracket from the opening one", () => {
        // One past the closer, so an operator includes it.
        expect(bracketTarget(text, 2)).toBe(11)
        expect(bracketTarget("x (y)", 0)).toBe(5)
    })

    test("% finds the opening bracket from the closing one", () => {
        expect(bracketTarget(text, 10)).toBe(2)
    })

    test("% matches a bracket the caret sits just after", () => {
        // A textarea caret is an insertion point, so it can rest after the
        // opening bracket rather than on it.
        expect(bracketTarget(text, 3)).toBe(11)
        expect(bracketTarget(text, 11)).toBe(2)
    })

    test("the bracket right behind the caret wins over a later one", () => {
        // From after the first pair, do not scan ahead to the second.
        expect(bracketTarget("(a) (b)", 1)).toBe(3)
        expect(bracketTarget("(a) (b)", 3)).toBe(0)
    })

    test("a line without brackets misses", () => {
        expect(bracketTarget("no brackets", 0)).toBeNull()
    })

    test("an unmatched bracket misses", () => {
        expect(bracketTarget("(unclosed", 0)).toBeNull()
    })
})

describe("vimFindTarget", () => {
    test("f jumps to the next occurrence, skipping the caret's own", () => {
        expect(vimFindTarget("alpha beta", 0, "a", "f")).toBe(4)
        expect(vimFindTarget("aba", 0, "a", "f")).toBe(2)
    })

    test("f stays on the caret's logical line", () => {
        expect(vimFindTarget("ab\ncd", 1, "c", "f")).toBeNull()
        expect(vimFindTarget("ab a", 0, "a", "f")).toBe(3)
    })

    test("t stops one short of the occurrence, or stays put when adjacent", () => {
        expect(vimFindTarget("abcd", 0, "c", "t")).toBe(1)
        expect(vimFindTarget("abc", 0, "b", "t")).toBe(0)
    })

    test("a t repeat moves past the occurrence it sits next to", () => {
        expect(vimFindTarget("xaxa", 0, "a", "t", true)).toBe(2)
        // The adjacent occurrence is the only one: the repeat misses.
        expect(vimFindTarget("xab", 0, "a", "t", true)).toBeNull()
    })

    test("F jumps to the previous occurrence", () => {
        expect(vimFindTarget("axb", 2, "a", "F")).toBe(0)
    })

    test("F and T from the line's first character find nothing", () => {
        // lastIndexOf clamps a negative position to 0, which would
        // "find" the character under the caret itself.
        expect(vimFindTarget("abc", 0, "a", "F")).toBeNull()
        expect(vimFindTarget("ab", 0, "a", "T")).toBeNull()
        expect(vimFindTarget("ab", 1, "a", "T", true)).toBeNull()
    })

    test("F stays on the caret's logical line", () => {
        expect(vimFindTarget("ab\ncda", 4, "a", "F")).toBeNull()
    })

    test("T stops one past the previous occurrence, or stays put when adjacent", () => {
        expect(vimFindTarget("xay", 2, "a", "T")).toBe(2)
        expect(vimFindTarget("ab", 1, "a", "T")).toBe(1)
    })

    test("a T repeat moves past the occurrence it sits next to", () => {
        expect(vimFindTarget("axa", 2, "a", "T", true)).toBe(1)
    })
})

describe("searchWrapIndex", () => {
    test("forward searches at or after from", () => {
        expect(searchWrapIndex("abc abc", "abc", 4, false)).toBe(4)
    })

    test("forward wraps to the first match", () => {
        expect(searchWrapIndex("abc abc", "abc", 7, false)).toBe(0)
        expect(searchWrapIndex("abc", "abc", 1, false)).toBe(0)
    })

    test("backward finds the last match that ends at or before from", () => {
        expect(searchWrapIndex("abc x abc", "abc", 8, true)).toBe(0)
        expect(searchWrapIndex("xxabc", "abc", 5, true)).toBe(2)
        expect(searchWrapIndex("abc zz", "abc", 3, true)).toBe(0)
    })

    test("backward from the first match wraps to the last one", () => {
        // Nothing can end at or before the very start of the text:
        // the wrap must not re-find the match at 0.
        expect(searchWrapIndex("abc abc", "abc", 0, true)).toBe(4)
        expect(searchWrapIndex("zz abc", "abc", 2, true)).toBe(3)
        expect(searchWrapIndex("abc", "abc", 0, true)).toBe(0)
    })

    test("misses return null, as does an empty query", () => {
        expect(searchWrapIndex("abc def", "zz", 4, true)).toBeNull()
        expect(searchWrapIndex("abc", "", 0, false)).toBeNull()
    })

    test("matches case-insensitively in both directions", () => {
        expect(searchWrapIndex("Alpha BETA alpha", "alpha", 0, false)).toBe(0)
        expect(searchWrapIndex("Alpha BETA alpha", "ALPHA", 1, false)).toBe(11)
        expect(searchWrapIndex("Alpha BETA alpha", "beta", 0, false)).toBe(6)
        expect(searchWrapIndex("Alpha BETA alpha", "alpha", 11, true)).toBe(0)
        expect(searchWrapIndex("Alpha BETA alpha", "BETA", 11, true)).toBe(6)
        expect(searchWrapIndex("Alpha BETA alpha", "beta", 0, true)).toBe(6)
    })
})

describe("searchMatchAt", () => {
    test("finds the case-insensitive match covering the caret", () => {
        expect(searchMatchAt("Alpha beta alpha", "alpha", 0)).toEqual([0, 5])
        expect(searchMatchAt("Alpha beta alpha", "ALPHA", 3)).toEqual([0, 5])
        expect(searchMatchAt("Alpha beta alpha", "alpha", 11)).toEqual([11, 16])
        expect(searchMatchAt("Alpha beta alpha", "beta", 6)).toEqual([6, 10])
    })

    test("a caret at the match end is after the match", () => {
        expect(searchMatchAt("alpha beta", "alpha", 5)).toBeNull()
        expect(searchMatchAt("alpha beta", "alpha", 7)).toBeNull()
        expect(searchMatchAt("alpha", "", 0)).toBeNull()
    })
})

describe("parenPair", () => {
    test("picks the innermost paren pair", () => {
        expect(parenPair("a (b (c) d) e", 6)).toEqual([5, 7])
        expect(parenPair("x (y) z", 0)).toEqual([2, 4])
    })

    test("ignores other bracket kinds and escaped parens", () => {
        expect(parenPair("a [b] c", 3)).toBeNull()
        expect(parenPair("\\(x\\)", 2)).toBeNull()
    })
})

describe("bracketPair", () => {
    test("picks the innermost pair that encloses the caret", () => {
        expect(bracketPair("a (b (c) d) e", 6)).toEqual([5, 7])
    })

    test("mixed bracket types nest by their own kind", () => {
        expect(bracketPair("(a [b] c)", 4)).toEqual([3, 5])
    })

    test("a closer that matches nothing pops the opener without pairing", () => {
        expect(bracketPair("(a ] b)", 4)).toBeNull()
    })

    test("escaped brackets never pair", () => {
        expect(bracketPair("\\(a\\)", 2)).toBeNull()
    })

    test("takes the first pair later on the caret's line", () => {
        expect(bracketPair("x (a) y (b)", 0)).toEqual([2, 4])
    })

    test("the caret on the closer still counts as inside", () => {
        expect(bracketPair("(a) (b)", 5)).toEqual([4, 6])
    })

    test("no pair at all returns null", () => {
        expect(bracketPair("abc", 1)).toBeNull()
    })
})

describe("quotePair", () => {
    test("pairs ASCII double quotes around the caret", () => {
        expect(quotePair('say "hi" ok', 6, '"')).toEqual([4, 7])
    })

    test("pairs curly quotes as their ASCII family", () => {
        expect(quotePair("say “hi” ok", 6, '"')).toEqual([4, 7])
        expect(quotePair("say ‘curly’ done", 6, "'")).toEqual([4, 10])
    })

    test("a close-shaped quote with none open is a misdirected opener", () => {
        // Jira turns i"abc" into i”abc”: the only pair starts at the ”.
        expect(quotePair("i”abc”", 2, '"')).toEqual([1, 5])
    })

    test("single and backtick families pair independently", () => {
        expect(quotePair("a 'quote' b", 5, "'")).toEqual([2, 8])
        expect(quotePair("code `x = 1` here", 8, "`")).toEqual([5, 11])
    })

    test("backticks ignore curly quotes, but quotes pair between backticks", () => {
        expect(quotePair("“a`x`b”c", 4, "`")).toEqual([2, 4])
        expect(quotePair("`a“b”c`", 3, '"')).toEqual([2, 4])
    })

    test("escaped quotes never pair", () => {
        expect(quotePair('\\" a \\" b', 3, '"')).toBeNull()
    })

    test("an unmatched quote or unknown family returns null", () => {
        expect(quotePair("it's", 3, "'")).toBeNull()
        expect(quotePair("abc", 1, "x")).toBeNull()
    })
})
