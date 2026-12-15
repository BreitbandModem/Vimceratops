/// <reference types="jest" />
/**
 * The adapter conformance suite: one set of Vim-operation cases every editor
 * adapter must pass. The fake adapter is the executable spec; the flat, rich,
 * model and mirror adapters point the same cases at their substrates.
 */
import type { Capabilities, EditorAdapter, Point } from "../src/editor/contract"

export interface AdapterFixture {
    readonly adapter: EditorAdapter
    /** The logical lines after the operation. */
    lines(): string[]
    /** The caret, for precise assertions. */
    caret(): Point
}

export interface AdapterHarness {
    name: string
    /** The capabilities this substrate declares; the suite skips cases it
     * cannot support and asserts the flags themselves. */
    capabilities: Capabilities
    /** Build a fresh editor with a collapsed caret, or an initial selection
     * when `head` is given. */
    create(lines: string[], caret: Point, head?: Point): AdapterFixture
    /** False while an adapter's write side is still being migrated. */
    writes?: boolean
    /** False when the test double cannot exercise editor-owned history. */
    undo?: boolean
    /** False when the substrate has no whole-document paragraph object. */
    paragraph?: boolean
    /** False when its paragraph object selects block contents (a rich page)
     * rather than whole lines. */
    paragraphLinewise?: boolean
}

function at(line: number, column = 0): Point {
    return { line, column }
}

export function runAdapterConformance(harness: AdapterHarness): void {
    const make = (
        lines: string[],
        caret: Point = at(0),
        head?: Point,
    ): AdapterFixture => harness.create(lines, caret, head)
    const caps = harness.capabilities
    const writes = harness.writes !== false
    const only = (supported: boolean) => supported ? test : test.skip

    describe(harness.name, () => {
        // ------------------------------------------------------- motions
        test("character motions cross a line break", () => {
            const one = make(["abc", "de"], at(0, 2))
            expect(one.adapter.move("forward_char", 1, false)).toBe(true)
            expect(one.caret()).toEqual(at(0, 3))
            expect(one.adapter.move("forward_char", 1, false)).toBe(true)
            expect(one.caret()).toEqual(at(1, 0))

            const back = make(["abc", "de"], at(1, 0))
            expect(back.adapter.move("backward_char", 1, false)).toBe(true)
            expect(back.caret()).toEqual(at(0, 3))
        })

        test("word and WORD motions follow Vim classes", () => {
            const word = make(["foo bar", "baz"], at(0, 0))
            word.adapter.move("forward_word", 1, false)
            expect(word.caret()).toEqual(at(0, 4))
            word.adapter.move("forward_word", 1, false)
            expect(word.caret()).toEqual(at(1, 0))
            word.adapter.move("backward_word", 1, false)
            expect(word.caret()).toEqual(at(0, 4))

            const big = make(["foo.bar baz"], at(0, 0))
            big.adapter.move("big_word", 1, false)
            expect(big.caret()).toEqual(at(0, 8))

            const end = make(["foo bar"], at(0, 0))
            end.adapter.move("word_end", 1, false)
            expect(end.caret()).toEqual(at(0, 3))
        })

        test("a count repeats the motion", () => {
            const fixture = make(["one two three"], at(0, 0))
            expect(fixture.adapter.move("forward_word", 2, false)).toBe(true)
            expect(fixture.caret()).toEqual(at(0, 8))
        })

        test("line motions preserve the column and clamp to the line", () => {
            const fixture = make(["one", "longer", "x"], at(0, 1))
            fixture.adapter.move("next_line", 1, false)
            expect(fixture.caret()).toEqual(at(1, 1))
            fixture.adapter.move("next_line", 1, false)
            expect(fixture.caret()).toEqual(at(2, 1))
            fixture.adapter.move("previous_line", 1, false)
            expect(fixture.caret()).toEqual(at(1, 1))
        })

        test("line edges and document edges", () => {
            const fixture = make(["  hello  "], at(0, 4))
            fixture.adapter.move("line_start", 1, false)
            expect(fixture.caret()).toEqual(at(0, 0))
            fixture.adapter.move("line_first_nonblank", 1, false)
            expect(fixture.caret()).toEqual(at(0, 2))
            fixture.adapter.move("line_end", 1, false)
            expect(fixture.caret()).toEqual(at(0, 9))

            const doc = make(["a", "bb"], at(0, 1))
            doc.adapter.move("document_start", 1, false)
            expect(doc.caret()).toEqual(at(0, 0))
            doc.adapter.move("document_end", 1, false)
            expect(doc.caret()).toEqual(at(1, 2))
        })

        test("f, t, F, T and their repeats", () => {
            const fixture = make(["abcabc"], at(0, 0))
            fixture.adapter.move({ find: "b", kind: "f", repeat: false }, 1, false)
            expect(fixture.caret()).toEqual(at(0, 1))
            const repeated = fixture.adapter.move(
                { find: "b", kind: "f", repeat: true },
                1,
                false,
            )
            expect(repeated).toBe(true)
            expect(fixture.caret()).toEqual(at(0, 4))

            const till = make(["abcabc"], at(0, 0))
            till.adapter.move({ find: "c", kind: "t", repeat: false }, 1, false)
            expect(till.caret()).toEqual(at(0, 1))

            const backward = make(["abcabc"], at(0, 4))
            backward.adapter.move({ find: "b", kind: "F", repeat: false }, 1, false)
            expect(backward.caret()).toEqual(at(0, 1))
        })

        test("a missing find target declines", () => {
            const fixture = make(["abc"], at(0, 0))
            expect(fixture.adapter.move(
                { find: "z", kind: "f", repeat: false },
                1,
                false,
            )).toBe(false)
        })

        // ------------------------------------------------------- objects
        test("quote and bracket objects select inside or around", () => {
            const quote = make(['a "hello" b'], at(0, 4))
            expect(quote.adapter.selectObject("quotes", false)).toBe(true)
            expect(quote.adapter.selectionText()).toBe("hello")
            expect(quote.adapter.selectObject("quotes", true)).toBe(true)
            expect(quote.adapter.selectionText()).toBe('"hello"')

            const paren = make(["x(a[b]c)y"], at(0, 2))
            expect(paren.adapter.selectObject("parens", false)).toBe(true)
            expect(paren.adapter.selectionText()).toBe("a[b]c")
            expect(paren.adapter.selectObject("parens", true)).toBe(true)
            expect(paren.adapter.selectionText()).toBe("(a[b]c)")
        })

        test("word objects include trailing space only when around", () => {
            const fixture = make(["foo bar"], at(0, 0))
            expect(fixture.adapter.selectObject("word", false)).toBe(true)
            expect(fixture.adapter.selectionText()).toBe("foo")
            expect(fixture.adapter.selectObject("word", true)).toBe(true)
            expect(fixture.adapter.selectionText()).toBe("foo ")
        })

        test("cw selects to the word end without trailing space", () => {
            const fixture = make(["foo bar"], at(0, 0))
            expect(fixture.adapter.selectObject("word", false, true)).toBe(true)
            expect(fixture.adapter.selectionText()).toBe("foo")
        })

        only(harness.paragraph !== false)("paragraph objects select whole lines", () => {
            const fixture = make(["a", "b", "", "c"], at(0, 0))
            expect(fixture.adapter.selectObject("paragraph", false)).toBe(true)
            if (harness.paragraphLinewise === false) {
                // A block boundary already delimits a paragraph, so the two
                // blocks are separate paragraphs.
                expect(fixture.adapter.selectionShape()).toBe("char")
                expect(fixture.adapter.selectionText()).toBe("a")
            } else {
                expect(fixture.adapter.selectionShape()).toBe("line")
                expect(fixture.adapter.selectionText()).toBe("a\nb\n")
            }
        })

        // ----------------------------------------------------- selection
        only(caps.linewise)("selectLines selects whole lines and extends", () => {
            const fixture = make(["one", "two", "three"], at(0, 1))
            expect(fixture.adapter.selectLines(1, false)).toBe(true)
            expect(fixture.adapter.selectionShape()).toBe("line")
            expect(fixture.adapter.selectionText()).toBe("one\n")
            expect(fixture.adapter.selectLines(2, true)).toBe(true)
            expect(fixture.adapter.selectionText()).toBe("one\ntwo\n")
        })

        only(caps.linewise)("converting between char and line selections", () => {
            const fixture = make(["one", "two"], at(0, 0))
            fixture.adapter.selectLines(2, false)
            expect(fixture.adapter.convertSelection("char")).toBe(true)
            expect(fixture.adapter.selectionText()).toBe("one\ntwo")
            expect(fixture.adapter.convertSelection("line")).toBe(true)
            expect(fixture.adapter.selectionText()).toBe("one\ntwo\n")
        })

        test("swap ends keeps the range and moves the caret", () => {
            const fixture = make(["one"], at(0, 0), at(0, 3))
            expect(fixture.adapter.selectionText()).toBe("one")
            expect(fixture.adapter.swapSelectionEnds()).toBe(true)
            expect(fixture.adapter.selectionText()).toBe("one")
            expect(fixture.caret()).toEqual(at(0, 0))
        })

        test("collapse keeps the requested end", () => {
            const start = make(["one"], at(0, 0), at(0, 3))
            expect(start.adapter.collapseSelection("start")).toBe(true)
            expect(start.adapter.selectionShape()).toBe("none")
            expect(start.caret()).toEqual(at(0, 0))

            const end = make(["one"], at(0, 0), at(0, 3))
            expect(end.adapter.collapseSelection("end")).toBe(true)
            expect(end.caret()).toEqual(at(0, 3))
        })

        // --------------------------------------------------------- edits
        only(writes)("x deletes up to the line end and stops there", async () => {
            const fixture = make(["abcdef"], at(0, 1))
            expect((await fixture.adapter.deleteChars(2)).ok).toBe(true)
            expect(fixture.lines()).toEqual(["adef"])
            expect(fixture.caret()).toEqual(at(0, 1))

            const atEnd = make(["abc"], at(0, 3))
            expect((await atEnd.adapter.deleteChars(1)).ok).toBe(false)
        })

        only(writes)("D deletes to the line end without the break", async () => {
            const fixture = make(["one", "two"], at(0, 1))
            expect((await fixture.adapter.deleteToLineEnd()).ok).toBe(true)
            expect(fixture.lines()).toEqual(["o", "two"])
            expect(fixture.caret()).toEqual(at(0, 1))
        })

        only(writes)("dd removes whole lines, including the last line", async () => {
            const middle = make(["one", "two", "three"], at(1, 1))
            expect(await middle.adapter.deleteLine(1))
                .toMatchObject({ ok: true, text: "two\n" })
            expect(middle.lines()).toEqual(["one", "three"])
            expect(middle.caret()).toEqual(at(1, 0))

            const last = make(["one", "two"], at(1, 0))
            expect(await last.adapter.deleteLine(1))
                .toMatchObject({ ok: true, text: "two\n" })
            expect(last.lines()).toEqual(["one"])
            expect(last.caret()).toEqual(at(0, 0))
        })

        only(writes)("cc empties the line but keeps it", async () => {
            const fixture = make(["one", "two"], at(0, 1))
            expect(await fixture.adapter.clearLine())
                .toMatchObject({ ok: true, text: "one\n" })
            expect(fixture.lines()).toEqual(["", "two"])
            expect(fixture.caret()).toEqual(at(0, 0))
        })

        only(writes)("o and O open a line and place the caret", async () => {
            const below = make(["one", "two"], at(0, 0))
            expect((await below.adapter.openLine("below")).ok).toBe(true)
            expect(below.lines()).toEqual(["one", "", "two"])
            expect(below.caret()).toEqual(at(1, 0))

            const above = make(["one", "two"], at(0, 0))
            expect((await above.adapter.openLine("above")).ok).toBe(true)
            expect(above.lines()).toEqual(["", "one", "two"])
            expect(above.caret()).toEqual(at(0, 0))
        })

        only(writes)("charwise and linewise put", async () => {
            const charwise = make(["abc"], at(0, 1))
            expect((await charwise.adapter.put("X", false, false)).ok).toBe(true)
            expect(charwise.lines()).toEqual(["aXbc"])
            expect(charwise.caret()).toEqual(at(0, 2))

            const linewise = make(["one", "two"], at(0, 0))
            expect((await linewise.adapter.put("X\n", true, true)).ok).toBe(true)
            expect(linewise.lines()).toEqual(["one", "X", "two"])
            expect(linewise.caret()).toEqual(at(1, 0))

            const before = make(["one", "two"], at(0, 0))
            expect((await before.adapter.put("X\n", true, false)).ok).toBe(true)
            expect(before.lines()).toEqual(["X", "one", "two"])
            expect(before.caret()).toEqual(at(0, 0))
        })

        only(writes)("multi-line insertions keep the caret in the new text", async () => {
            const put = make(["xyz"], at(0, 1))
            expect((await put.adapter.put("a\nb", false, false)).ok).toBe(true)
            expect(put.lines()).toEqual(["xa", "byz"])
            expect(put.caret()).toEqual(at(1, 1))

            const replace = make(["foo bar"], at(0, 0))
            replace.adapter.selectObject("word", false)
            expect((await replace.adapter.replaceSelection("a\nb")).ok).toBe(true)
            expect(replace.lines()).toEqual(["a", "b bar"])
            expect(replace.caret()).toEqual(at(1, 1))
        })

        only(writes)("r replaces characters on the line", async () => {
            const fixture = make(["abc"], at(0, 1))
            expect((await fixture.adapter.replaceChar("X", 2)).ok).toBe(true)
            expect(fixture.lines()).toEqual(["aXX"])
            expect(fixture.caret()).toEqual(at(0, 3))
        })

        only(writes)("visual delete and change", async () => {
            const chars = make(["foo bar"], at(0, 0))
            chars.adapter.selectObject("word", false)
            expect(await chars.adapter.deleteSelection(false))
                .toMatchObject({ ok: true, text: "foo" })
            expect(chars.lines()).toEqual([" bar"])
            expect(chars.caret()).toEqual(at(0, 0))

            const lines = make(["one", "two", "three"], at(0, 0))
            lines.adapter.selectLines(2, false)
            expect(await lines.adapter.deleteSelection(true))
                .toMatchObject({ ok: true, text: "one\ntwo\n" })
            expect(lines.lines()).toEqual(["three"])
            expect(lines.caret()).toEqual(at(0, 0))
        })

        only(writes)("visual put replaces the selection", async () => {
            const chars = make(["foo bar"], at(0, 0))
            chars.adapter.selectObject("word", false)
            expect((await chars.adapter.replaceSelection("X")).ok).toBe(true)
            expect(chars.lines()).toEqual(["X bar"])
            expect(chars.caret()).toEqual(at(0, 1))

            const lines = make(["one", "two"], at(0, 0))
            lines.adapter.selectLines(1, false)
            expect((await lines.adapter.replaceSelection("X\n", true)).ok).toBe(true)
            expect(lines.lines()).toEqual(["X", "two"])
            expect(lines.caret()).toEqual(at(0, 0))
        })

        only(writes && caps.indent)("indent and outdent move the caret with the lines", async () => {
            const fixture = make(["one", "two"], at(0, 1))
            fixture.adapter.selectLines(2, false)
            expect((await fixture.adapter.indent(1, true)).ok).toBe(true)
            expect(fixture.lines()).toEqual(["  one", "  two"])
            expect(fixture.caret()).toEqual(at(1, 2))

            const outdent = make(["  one", "  two"], at(0, 0))
            outdent.adapter.selectLines(2, false)
            expect((await outdent.adapter.indent(-1, true)).ok).toBe(true)
            expect(outdent.lines()).toEqual(["one", "two"])
            expect(outdent.caret()).toEqual(at(1, 0))
        })

        only(writes && caps.history === "editor" && harness.undo !== false)("undo restores the document and redo reapplies it", async () => {
            const fixture = make(["abc"], at(0, 0))
            await fixture.adapter.deleteChars(1)
            expect(fixture.lines()).toEqual(["bc"])
            expect(await fixture.adapter.undo()).toBe(true)
            expect(fixture.lines()).toEqual(["abc"])
            expect(await fixture.adapter.redo()).toBe(true)
            expect(fixture.lines()).toEqual(["bc"])
        })

        // -------------------------------------------------------- search
        only(caps.search)("literal search moves to the match and wraps", () => {
            const fixture = make(["alpha beta alpha"], at(0, 0))
            expect(fixture.adapter.search("alpha", "forward")).toBe(true)
            expect(fixture.adapter.selectionText()).toBe("alpha")
            expect(fixture.caret()).toEqual(at(0, 16))

            const backward = make(["alpha beta alpha"], at(0, 6))
            expect(backward.adapter.search("alpha", "backward")).toBe(true)
            expect(backward.adapter.selectionText()).toBe("alpha")
            expect(backward.caret()).toEqual(at(0, 5))
        })

        only(caps.search)("a missing search match declines", () => {
            const fixture = make(["alpha"], at(0, 0))
            expect(fixture.adapter.search("zulu", "forward")).toBe(false)
        })

        only(caps.search)("searchWord finds the next word under the caret", () => {
            const fixture = make(["foo bar foo"], at(0, 1))
            expect(fixture.adapter.searchWord("forward")).toBe(true)
            expect(fixture.adapter.selectionText()).toBe("foo")
            expect(fixture.caret()).toEqual(at(0, 11))
        })

        only(caps.search)("searchMatch selects the current or next match with a count", () => {
            const current = make(["foo bar foo baz foo"], at(0, 9))
            expect(current.adapter.searchMatch("foo", "forward")).toBe(true)
            expect(current.adapter.selectionText()).toBe("foo")
            expect(current.caret()).toEqual(at(0, 11))
            expect(current.adapter.searchMatch("foo", "forward", 2)).toBe(true)
            expect(current.adapter.selectionText()).toBe("foo")
            expect(current.caret()).toEqual(at(0, 19))

            const ahead = make(["foo bar foo baz foo"], at(0, 4))
            expect(ahead.adapter.searchMatch("foo", "forward")).toBe(true)
            expect(ahead.caret()).toEqual(at(0, 11))
            expect(ahead.adapter.searchMatch("zulu", "forward")).toBe(false)

            const back = make(["foo bar foo baz foo"], at(0, 4))
            expect(back.adapter.searchMatch("foo", "backward")).toBe(true)
            expect(back.adapter.selectionText()).toBe("foo")
            expect(back.caret()).toEqual(at(0, 3))
            expect(back.adapter.searchMatch("foo", "backward")).toBe(true)
            expect(back.caret()).toEqual(at(0, 3))
            expect(back.adapter.searchMatch("foo", "backward", 2)).toBe(true)
            expect(back.caret()).toEqual(at(0, 19))
        })

        only(caps.search)("searchMatch extends a visual selection to the next match", () => {
            const fixture = make(["foo bar foo baz foo"], at(0, 8), at(0, 11))
            expect(fixture.adapter.searchMatch("foo", "forward", 1, true))
                .toBe(true)
            expect(fixture.adapter.selectionText()).toBe("foo baz foo")
            expect(fixture.caret()).toEqual(at(0, 19))

            const backward = make(
                ["foo bar foo baz foo"],
                at(0, 8),
                at(0, 11),
            )
            expect(backward.adapter.searchMatch("foo", "backward", 1, true))
                .toBe(true)
            expect(backward.adapter.selectionText()).toBe("foo bar foo")
        })

        // ---------------------------------------------------- capabilities
        test("declares its structural capabilities", () => {
            const fixture = make(["one"], at(0, 0))
            expect(fixture.adapter.capabilities.linewise).toBe(caps.linewise)
            expect(fixture.adapter.capabilities.search).toBe(caps.search)
            expect(fixture.adapter.capabilities.history).toBe(caps.history)
        })
    })
}
