/**
 * Executable spec for the flat write path, run against FakeSurface. The
 * migrated lanes are arithmetic over a snapshot plus one `apply`, so the
 * bounds/positions are pinned here without a DOM. The real flat driver's
 * channel is covered by `surface_flat.test.ts` and the e2e matrix.
 */
import { Snapshot } from "../src/vim/surface/contract"
import { FakeSurface, FakeSurfaceProbe } from "../src/vim/surface/testing/fake"
import { lineChangeRange, lineDeleteRange } from "../src/vim/edit"
import { openLinePlan, putPlan } from "../src/vim/put"
import { changeWordRange } from "../src/vim/operator"
import { replaceCharPlan } from "../src/vim/find"
import { parenPair, quotePair } from "../src/vim/text"
import {
    extendSelection,
    lineSelectionFocusStart,
    lineSelectionSpan,
    swappedSelection,
    textObjectSelection,
    visualMoveTarget,
    visualPutRange,
} from "../src/vim/visual"

function snap(
    text: string,
    selection: { anchor: number; head?: number } = { anchor: 0 },
): Snapshot {
    return new FakeSurface({ text, selection }).snapshot()
}

describe("dd bounds", () => {
    const text = "one\ntwo\nthree"

    test("a middle line goes with its newline", () => {
        expect(lineDeleteRange(snap(text, { anchor: 5 }))).toEqual({
            from: 4,
            to: 8,
            text: "two\n",
        })
    })

    test("the last line absorbs the preceding newline", () => {
        expect(lineDeleteRange(snap("one\ntwo", { anchor: 5 }))).toEqual({
            from: 3,
            to: 7,
            text: "two\n",
        })
    })

    test("a trailing blank line is removed by its own newline", () => {
        expect(lineDeleteRange(snap("one\ntwo\n", { anchor: 8 }))).toEqual({
            from: 7,
            to: 8,
            text: "\n",
        })
    })

    test("an empty field reports an empty line, as today", () => {
        expect(lineDeleteRange(snap(""))).toEqual({
            from: 0,
            to: 0,
            text: "\n",
        })
    })
})

describe("cc bounds", () => {
    test("empties the line's content but keeps its newline", () => {
        expect(lineChangeRange(snap("one\ntwo\nthree", { anchor: 5 }))).toEqual({
            from: 4,
            to: 7,
            text: "two\n",
        })
    })

    test("an already empty line is a caret move, not an edit", () => {
        expect(lineChangeRange(snap("one\n\ntwo", { anchor: 4 }))).toEqual({
            from: 4,
            to: 4,
            text: "\n",
        })
    })
})

describe("p/P positions", () => {
    test("charwise p and P insert at the caret", () => {
        expect(putPlan(snap("abc", { anchor: 1 }), "X", false, false))
            .toEqual({ from: 1, text: "X", caret: 2 })
        expect(putPlan(snap("abc", { anchor: 1 }), "X", false, true))
            .toEqual({ from: 1, text: "X", caret: 2 })
    })

    test("linewise below and above a middle line", () => {
        expect(putPlan(snap("one\ntwo", { anchor: 1 }), "X\n", true, false))
            .toEqual({ from: 4, text: "X\n", caret: 6 })
        expect(putPlan(snap("one\ntwo", { anchor: 5 }), "X\n", true, true))
            .toEqual({ from: 4, text: "X\n", caret: 6 })
    })

    test("linewise below the last line carries its newline", () => {
        expect(putPlan(snap("one\ntwo", { anchor: 6 }), "X\n", true, false))
            .toEqual({ from: 7, text: "\nX", caret: 9 })
    })

    test("linewise above the first line", () => {
        expect(putPlan(snap("one\ntwo", { anchor: 1 }), "X\n", true, true))
            .toEqual({ from: 0, text: "X\n", caret: 2 })
    })
})

describe("o/O positions", () => {
    test("below and above a middle line", () => {
        expect(openLinePlan(snap("one\ntwo", { anchor: 1 }), false))
            .toEqual({ from: 3, text: "\n", caret: 4 })
        expect(openLinePlan(snap("one\ntwo", { anchor: 5 }), true))
            .toEqual({ from: 4, text: "\n", caret: 4 })
    })

    test("below the last line and above the first", () => {
        expect(openLinePlan(snap("one\ntwo", { anchor: 6 }), false))
            .toEqual({ from: 7, text: "\n", caret: 8 })
        expect(openLinePlan(snap("one\ntwo", { anchor: 1 }), true))
            .toEqual({ from: 0, text: "\n", caret: 0 })
    })
})

describe("operator range transforms", () => {
    test("cw keeps trailing whitespace out of the range", () => {
        expect(changeWordRange(snap("foo bar", { anchor: 0 }))).toEqual([0, 3])
        expect(changeWordRange(snap("foo bar", { anchor: 1 }))).toEqual([1, 3])
    })

    test("a caret at the change target has no range", () => {
        expect(changeWordRange(snap("foo", { anchor: 3 }))).toBeNull()
    })

    test("visual motions keep the anchor and move the head", () => {
        expect(extendSelection(snap("abc", { anchor: 1 }), 3))
            .toEqual({ anchor: 1, head: 3 })
        expect(extendSelection(snap("abc", { anchor: 2, head: 1 }), 3))
            .toEqual({ anchor: 2, head: 3 })
    })
})

describe("visual flat selection transforms", () => {
    const text = "one\ntwo\nthree"

    test("line spans cover the selected lines with their newlines", () => {
        expect(lineSelectionSpan(snap(text, { anchor: 5 }), {
            anchor: 1,
            focus: 1,
        })).toEqual({ from: 4, to: 8, backward: false })
        expect(lineSelectionSpan(snap(text, { anchor: 5 }), {
            anchor: 0,
            focus: 2,
        })).toEqual({ from: 0, to: 13, backward: false })
    })

    test("a backward selection keeps its direction", () => {
        expect(lineSelectionSpan(snap(text, { anchor: 5 }), {
            anchor: 2,
            focus: 0,
        })).toEqual({ from: 0, to: 13, backward: true })
        expect(lineSelectionSpan(snap(text, { anchor: 5 }), {
            anchor: 1,
            focus: 1,
            reversed: true,
        })).toEqual({ from: 4, to: 8, backward: true })
    })

    test("v conversion drops the last line's newline", () => {
        expect(lineSelectionSpan(snap(text, { anchor: 5 }), {
            anchor: 0,
            focus: 1,
        }, false)).toEqual({ from: 0, to: 7, backward: false })
    })

    test("the focus line's start and visual put ranges", () => {
        expect(lineSelectionFocusStart(snap(text, { anchor: 5 }), {
            anchor: 0,
            focus: 2,
        })).toBe(8)
        expect(visualPutRange(snap("abcdef", { anchor: 1, head: 4 }), "XY", false))
            .toEqual({ from: 1, to: 4, text: "XY" })
        expect(visualPutRange(snap(text, { anchor: 5, head: 7 }), "X\n", true))
            .toEqual({ from: 4, to: 7, text: "X" })
        expect(visualPutRange(snap("abc", { anchor: 1 }), "X", false))
            .toBeNull()
    })

    test("character and line moves clamp like the flat lane", () => {
        expect(visualMoveTarget(snap("ab", { anchor: 0 }), "backward", "character"))
            .toBe(0)
        expect(visualMoveTarget(snap("ab", { anchor: 1 }), "forward", "character"))
            .toBe(2)
        expect(visualMoveTarget(snap(text, { anchor: 1 }), "forward", "line"))
            .toBe(5)
        expect(visualMoveTarget(snap(text, { anchor: 10 }), "backward", "line"))
            .toBe(6)
    })
})

describe("visual DOM selection transforms", () => {
    // The DOM surface's text() is editorText's block-per-line form: every
    // block contributes `text + "\n"`, including the last.
    const dom = "begin (first\nsecond) end\n"

    test("paren objects find a pair that spans blocks", () => {
        const caret = dom.indexOf("second") + 2
        const snap = new FakeSurface({
            text: dom,
            selection: { anchor: caret },
        }).snapshot()

        expect(textObjectSelection(snap, parenPair, false)).toEqual({
            anchor: dom.indexOf("(") + 1,
            head: dom.indexOf(")"),
        })
        expect(textObjectSelection(snap, parenPair, true)).toEqual({
            anchor: dom.indexOf("("),
            head: dom.indexOf(")") + 1,
        })
    })

    test("a missing pair has no text-object range", () => {
        const snap = new FakeSurface({
            text: "no pairs here\n",
            selection: { anchor: 4 },
        }).snapshot()

        expect(textObjectSelection(snap, quotePair, false)).toBeNull()
        expect(textObjectSelection(snap, quotePair, true)).toBeNull()
    })

    test("line spans tolerate editorText's trailing block separator", () => {
        const text = "one\ntwo\nthree\n"
        const snap = new FakeSurface({
            text,
            selection: { anchor: 4 },
        }).snapshot()

        // The real lines are 0..2; the last "\n" is only the separator the
        // DOM text form adds after its final block. A selection over lines
        // 1-2 ends at the following line start, as the rich lane's span did.
        expect(lineSelectionSpan(snap, { anchor: 1, focus: 2 }))
            .toEqual({ from: 4, to: 14, backward: false })
    })

    test("swap-ends keeps the direction through a snapshot round-trip", () => {
        const surface = new FakeSurface({
            text: "abcdef",
            selection: { anchor: 1, head: 4 },
        })

        expect(swappedSelection(surface.snapshot()))
            .toEqual({ anchor: 4, head: 1 })
        expect(surface.setSelection(4, 1)).toBe(true)
        expect(swappedSelection(surface.snapshot()))
            .toEqual({ anchor: 1, head: 4 })

        // A collapsed selection stays collapsed whichever end is active.
        expect(surface.setSelection(3, 3)).toBe(true)
        expect(swappedSelection(surface.snapshot()))
            .toEqual({ anchor: 3, head: 3 })
    })
})

describe("r replacement", () => {
    test("replaces one code unit and lands the caret after the character", () => {
        expect(replaceCharPlan(snap("abc", { anchor: 1 }), "X"))
            .toEqual({ from: 1, to: 2, text: "X", caret: 2 })
    })

    test("an astral replacement advances by its UTF-16 length", () => {
        expect(replaceCharPlan(snap("ab", { anchor: 0 }), "😀"))
            .toEqual({ from: 0, to: 1, text: "😀", caret: 2 })
    })

    test("a hard break or the end of the text is not replaceable", () => {
        expect(replaceCharPlan(snap("a\nb", { anchor: 1 }), "X")).toBeNull()
        expect(replaceCharPlan(snap("abc", { anchor: 3 }), "X")).toBeNull()
    })
})

describe("write grouping", () => {
    test("transaction groups a counted sequence into one undo step", () => {
        const surface = new FakeSurface({ text: "ab", selection: { anchor: 2 } })
        const probe = new FakeSurfaceProbe(surface)
        const steps = probe.undoSteps()

        surface.transaction("3p", () => {
            surface.apply({ from: 2, to: 2, text: "X", select: { anchor: 3 } })
            surface.apply({ from: 3, to: 3, text: "Y", select: { anchor: 4 } })
        })

        expect(probe.undoSteps()).toBe(steps + 1)
        expect(surface.snapshot().text()).toBe("abXY")
        expect(surface.undo()).toBe(true)
        expect(surface.snapshot().text()).toBe("ab")
    })
})
