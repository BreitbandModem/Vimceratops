/// <reference types="jest" />
/**
 * Command plans over FakeSurface: the executable-spec snapshot, no DOM and
 * no editing commands. These pin the range/plan arithmetic that the command
 * modules delegate to the surface.
 */
import { FakeSurface } from "../src/vim/surface/testing/fake"
import { lineChangeRange, lineDeleteRange } from "../src/vim/edit"
import { motionOffset, wordStartOffset } from "../src/vim/motion"
import { findOffset } from "../src/vim/find"
import { openLinePlan, putPlan } from "../src/vim/put"

function snap(text: string, anchor: number, head = anchor) {
    return new FakeSurface({ text, selection: { anchor, head } }).snapshot()
}

describe("command plans over FakeSurface", () => {
    test("dd takes the caret line and its newline", () => {
        expect(lineDeleteRange(snap("one\ntwo\nthree", 5))).toEqual({
            from: 4,
            to: 8,
            text: "two\n",
        })
    })

    test("dd on the last line absorbs the preceding newline", () => {
        expect(lineDeleteRange(snap("one\ntwo", 5))).toEqual({
            from: 3,
            to: 7,
            text: "two\n",
        })
    })

    test("cc keeps the line's newline", () => {
        expect(lineChangeRange(snap("one\ntwo", 5))).toEqual({
            from: 4,
            to: 7,
            text: "two\n",
        })
    })

    test("o and O place the newline and the insert caret", () => {
        expect(openLinePlan(snap("one\ntwo", 5), false)).toEqual({
            from: 7,
            text: "\n",
            caret: 8,
        })
        expect(openLinePlan(snap("one\ntwo", 5), true)).toEqual({
            from: 4,
            text: "\n",
            caret: 4,
        })
    })

    test("p/P plans differ for charwise and linewise", () => {
        expect(putPlan(snap("one\ntwo", 5), "XY", false, false)).toEqual({
            from: 5,
            text: "XY",
            caret: 7,
        })
        expect(putPlan(snap("one\ntwo", 5), "XY\n", true, false)).toEqual({
            from: 7,
            text: "\nXY",
            caret: 10,
        })
        expect(putPlan(snap("one\ntwo", 5), "XY\n", true, true)).toEqual({
            from: 4,
            text: "XY\n",
            caret: 7,
        })
    })

    test("motion and find offsets come from the snapshot text", () => {
        expect(motionOffset(snap("foo bar", 0), "big_word")).toBe(4)
        expect(wordStartOffset(snap("foo bar", 0), "forward")).toBe(4)
        expect(findOffset(snap("foo bar", 0), "b", "f")).toBe(4)
        expect(findOffset(snap("foo bar", 0), "z", "f")).toBeNull()
    })
})
