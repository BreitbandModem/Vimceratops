import {
    lineSelectionBounds,
    visual_around_big_word,
    visual_around_brackets,
    visual_around_paragraph,
    visual_around_parens,
    visual_around_quotes,
    visual_around_single_quotes,
    visual_around_word,
    visual_backward_char,
    visual_backward_word,
    visual_change,
    visual_delete,
    visual_deselect,
    visual_forward_char,
    visual_forward_word,
    visual_inside_backticks,
    visual_inside_big_word,
    visual_inside_brackets,
    visual_inside_paragraph,
    visual_inside_parens,
    visual_inside_quotes,
    visual_inside_single_quotes,
    visual_inside_word,
    visual_line_change,
    visual_line_delete,
    visual_line_deselect,
    visual_line_motion,
    visual_line_next,
    visual_line_previous,
    visual_line_put,
    visual_line_start,
    visual_line_swap_ends,
    visual_line_to_char,
    visual_line_yank,
    visual_motion,
    visual_next_line,
    visual_previous_line,
    visual_put,
    visual_swap_ends,
    visual_yank,
} from "../src/vim/visual"
import {
    caretAt,
    installContentEditable,
    installExecCommand,
    removeContentEditable,
    removeExecCommand,
    rich,
    textarea,
} from "./test_helpers"

beforeEach(() => {
    installExecCommand()
    installContentEditable()
})
afterEach(() => {
    removeExecCommand()
    removeContentEditable()
    document.body.innerHTML = ""
})

const selection = (editor: HTMLTextAreaElement) => [
    editor.selectionStart,
    editor.selectionEnd,
    editor.selectionDirection,
]

describe("character and line motions", () => {
    test("extend a selection one character each way and clamp at the edges", () => {
        const editor = textarea("abcd", 1, 1)
        expect(visual_forward_char(editor)).toBe(true)
        expect(selection(editor)).toEqual([1, 2, "forward"])

        editor.setSelectionRange(1, 2, "backward")
        expect(visual_backward_char(editor)).toBe(true)
        expect(selection(editor)).toEqual([0, 2, "backward"])

        const atStart = textarea("abcd", 0, 0)
        expect(visual_backward_char(atStart)).toBe(true)
        expect(selection(atStart)).toEqual([0, 0, "forward"])
    })

    test("move the focus a line down and up at the same column", () => {
        const editor = textarea("one\ntwo\nthree", 1, 1)
        expect(visual_next_line(editor)).toBe(true)
        expect(selection(editor)).toEqual([1, 5, "forward"])

        editor.setSelectionRange(5, 5)
        expect(visual_previous_line(editor)).toBe(true)
        expect(selection(editor)).toEqual([1, 5, "backward"])
    })

    test("visual_motion extends to a line end", () => {
        const editor = textarea("one\ntwo", 1, 1)
        expect(visual_motion(editor, "line_end")).toBe(true)
        expect(selection(editor)).toEqual([1, 3, "forward"])
    })

    test("rejects an unknown or missing motion", () => {
        const editor = textarea("one", 0, 0)
        expect(visual_motion(editor)).toBe(false)
        expect(visual_motion(editor, "not-a-motion")).toBe(false)
    })

    test("swaps which end is active", () => {
        const editor = textarea("abcd", 0, 2, "forward")
        expect(visual_swap_ends(editor)).toBe(true)
        expect(editor.selectionDirection).toBe("backward")
        expect(visual_swap_ends(editor)).toBe(true)
        expect(editor.selectionDirection).toBe("forward")
    })

    test("forward and backward word extend the selection", () => {
        const editor = textarea("alpha beta gamma", 0, 0)
        expect(visual_forward_word(editor)).toBe(true)
        expect(selection(editor)).toEqual([0, 6, "forward"])

        editor.setSelectionRange(13, 13)
        expect(visual_backward_word(editor)).toBe(true)
        expect(selection(editor)).toEqual([11, 13, "backward"])
    })
})

describe("text objects", () => {
    test("quotes inside and around", () => {
        let editor = textarea('say "hi" there', 6, 6)
        expect(visual_inside_quotes(editor)).toBe(true)
        expect(
            editor.value.slice(editor.selectionStart, editor.selectionEnd),
        ).toBe("hi")
        expect(visual_around_quotes(editor)).toBe(true)
        expect(
            editor.value.slice(editor.selectionStart, editor.selectionEnd),
        ).toBe('"hi"')
        expect(editor.selectionStart).toBe(4)
        expect(editor.selectionEnd).toBe(8)

        editor = textarea("it 'is' fine", 4, 4)
        expect(visual_inside_single_quotes(editor)).toBe(true)
        expect(
            editor.value.slice(editor.selectionStart, editor.selectionEnd),
        ).toBe("is")
    })

    test("parens and brackets", () => {
        let editor = textarea("(alpha)", 3, 3)
        expect(visual_inside_parens(editor)).toBe(true)
        expect(
            editor.value.slice(editor.selectionStart, editor.selectionEnd),
        ).toBe("alpha")
        expect(visual_around_parens(editor)).toBe(true)
        expect(
            editor.value.slice(editor.selectionStart, editor.selectionEnd),
        ).toBe("(alpha)")

        editor = textarea("[beta]", 2, 2)
        expect(visual_inside_brackets(editor)).toBe(true)
        expect(
            editor.value.slice(editor.selectionStart, editor.selectionEnd),
        ).toBe("beta")
        expect(visual_around_brackets(editor)).toBe(true)
        expect(
            editor.value.slice(editor.selectionStart, editor.selectionEnd),
        ).toBe("[beta]")
    })

    test("backticks", () => {
        const editor = textarea("say `hi` there", 6, 6)
        expect(visual_inside_backticks(editor)).toBe(true)
        expect(
            editor.value.slice(editor.selectionStart, editor.selectionEnd),
        ).toBe("hi")
    })

    test("small and big words", () => {
        let editor = textarea("alpha beta", 2, 2)
        expect(visual_inside_word(editor)).toBe(true)
        expect(
            editor.value.slice(editor.selectionStart, editor.selectionEnd),
        ).toBe("alpha")
        expect(visual_around_word(editor)).toBe(true)
        expect(
            editor.value.slice(editor.selectionStart, editor.selectionEnd),
        ).toBe("alpha ")

        editor = textarea("alpha.beta gamma", 2, 2)
        expect(visual_inside_big_word(editor)).toBe(true)
        expect(
            editor.value.slice(editor.selectionStart, editor.selectionEnd),
        ).toBe("alpha.beta")
        expect(visual_around_big_word(editor)).toBe(true)
        expect(
            editor.value.slice(editor.selectionStart, editor.selectionEnd),
        ).toBe("alpha.beta ")
    })

    test("a missing pair leaves the selection alone", () => {
        const editor = textarea("no quotes here", 0, 0)
        expect(visual_inside_quotes(editor)).toBe(false)
        expect(selection(editor)).toEqual([0, 0, "none"])
    })

    test("paragraphs inside and around", () => {
        const inside = textarea("one\n\ntwo", 1, 1)
        expect(visual_inside_paragraph(inside)).toBe(true)
        expect(
            inside.value.slice(inside.selectionStart, inside.selectionEnd),
        ).toBe("one\n")

        const around = textarea("one\n\ntwo", 1, 1)
        expect(visual_around_paragraph(around)).toBe(true)
        expect(
            around.value.slice(around.selectionStart, around.selectionEnd),
        ).toBe("one\n\n")
    })
})

describe("visual line mode", () => {
    test("starts on the caret's line and extends down", () => {
        const editor = textarea("one\ntwo\nthree", 5, 5)
        expect(visual_line_start(editor)).toBe(true)
        expect(selection(editor)).toEqual([4, 8, "forward"])

        expect(visual_line_next(editor)).toBe(true)
        expect(selection(editor)).toEqual([4, 13, "forward"])

        expect(visual_line_previous(editor)).toBe(true)
        expect(selection(editor)).toEqual([4, 8, "forward"])
    })

    test("extends a character selection over both of its lines", () => {
        const editor = textarea("one\ntwo\nthree", 1, 6)
        expect(visual_line_start(editor)).toBe(true)
        expect(selection(editor)).toEqual([0, 8, "forward"])
    })

    test("keeps a backward character selection's direction", () => {
        const editor = textarea("one\ntwo\nthree", 1, 6, "backward")
        expect(visual_line_start(editor)).toBe(true)
        expect(selection(editor)).toEqual([0, 8, "backward"])
    })

    test("extends within one line to that whole line", () => {
        const editor = textarea("one\ntwo", 1, 2)
        expect(visual_line_start(editor)).toBe(true)
        expect(selection(editor)).toEqual([0, 4, "forward"])
    })

    test("v returns to a characterwise selection without the last newline", () => {
        const editor = textarea("one\ntwo\nthree", 5, 5)
        visual_line_start(editor)
        visual_line_next(editor)
        expect(visual_line_to_char(editor)).toBe(true)
        expect(selection(editor)).toEqual([4, 13, "forward"])
    })

    test("v keeps the line selection's direction", () => {
        const editor = textarea("one\ntwo\nthree", 1, 6, "backward")
        visual_line_start(editor)
        expect(visual_line_to_char(editor)).toBe(true)
        expect(selection(editor)).toEqual([0, 7, "backward"])
    })

    test("moves to the document end and swaps the active end", () => {
        const editor = textarea("one\ntwo\nthree", 5, 5)
        visual_line_start(editor)
        expect(visual_line_motion(editor, "document_end")).toBe(true)
        expect(selection(editor)).toEqual([4, 13, "forward"])
        expect(visual_line_swap_ends(editor)).toBe(true)
        expect(selection(editor)).toEqual([4, 13, "backward"])
    })

    test("lineSelectionBounds clamps to the buffer", () => {
        expect(lineSelectionBounds({ anchor: 5, focus: 2 }, 3)).toEqual({
            first: 2,
            last: 2,
            anchor: 2,
            focus: 2,
        })
        expect(lineSelectionBounds({ anchor: 2, focus: 0 }, 3)).toEqual({
            first: 0,
            last: 2,
            anchor: 2,
            focus: 0,
        })
    })

    test("yanks complete lines and collapses to the first line", () => {
        const editor = textarea("one\ntwo\nthree", 5, 5)
        visual_line_start(editor)
        visual_line_next(editor)
        expect(visual_line_yank(editor)).toBe("two\nthree\n")
        expect(editor.selectionStart).toBe(4)
        expect(editor.selectionEnd).toBe(4)
    })

    test("deselects into the focus line's start", () => {
        const editor = textarea("one\ntwo\nthree", 5, 5)
        visual_line_start(editor)
        visual_line_next(editor)
        expect(visual_line_deselect(editor)).toBe(true)
        expect(editor.selectionStart).toBe(8)
        expect(editor.selectionEnd).toBe(8)
    })

    test("changes the selected line", () => {
        const editor = textarea("one\ntwo\nthree", 5, 5)
        visual_line_start(editor)
        expect(visual_line_change(editor))
            .toMatchObject({ text: "two\n", linewise: true })
        expect(editor.value).toBe("one\nthree")
    })

    test("deletes the selected line and reports it linewise", () => {
        const editor = textarea("one\ntwo\nthree", 5, 5)
        visual_line_start(editor)
        expect(visual_line_delete(editor))
            .toMatchObject({ text: "two\n", linewise: true })
        expect(editor.value).toBe("one\nthree")
    })
})

describe("delete, yank, change and put", () => {
    test("deletes the selected characters", () => {
        const editor = textarea("abcdef", 1, 4)
        expect(visual_delete(editor))
            .toMatchObject({ text: "bcd", linewise: false })
        expect(editor.value).toBe("aef")
    })

    test("declines a collapsed selection", () => {
        const editor = textarea("abcdef", 2, 2)
        expect(visual_delete(editor)).toBe(false)
        expect(editor.value).toBe("abcdef")
    })

    test("yanks and collapses to the selection start", () => {
        const editor = textarea("abcdef", 1, 4)
        expect(visual_yank(editor)).toBe("bcd")
        expect(editor.selectionStart).toBe(1)
        expect(editor.selectionEnd).toBe(1)
    })

    test("deselects to the active end", () => {
        let editor = textarea("abcdef", 1, 4, "forward")
        expect(visual_deselect(editor)).toBe(true)
        expect(editor.selectionStart).toBe(4)

        editor = textarea("abcdef", 1, 4, "backward")
        expect(visual_deselect(editor)).toBe(true)
        expect(editor.selectionStart).toBe(1)
    })

    test("change deletes the selection", () => {
        const editor = textarea("abcdef", 1, 4)
        expect(visual_change(editor))
            .toMatchObject({ text: "bcd", linewise: false })
        expect(editor.value).toBe("aef")
    })

    test("charwise put replaces the selected characters", () => {
        const editor = textarea("abcdef", 1, 4)
        expect(visual_put(editor, "XY")).toBe(true)
        expect(editor.value).toBe("aXYef")
    })

    test("linewise put replaces the touched lines", () => {
        const editor = textarea("one\ntwo\nthree", 5, 7)
        expect(visual_put(editor, "X\n", true)).toBe(true)
        expect(editor.value).toBe("one\nX\nthree")
    })

    test("linewise put over selected whole lines", () => {
        const editor = textarea("one\ntwo\nthree", 5, 5)
        visual_line_start(editor)
        expect(visual_line_put(editor, "X\n", true)).toBe(true)
        expect(editor.value).toBe("one\nX\nthree")
    })
})

describe("rich editors", () => {
    function paragraphEditor(markup: string): HTMLElement {
        return rich(markup)
    }

    test("text objects read the block's raw text", () => {
        const editor = paragraphEditor('<p>say "hi"</p>')
        caretAt(editor.querySelector("p").firstChild, 6)
        expect(visual_inside_quotes(editor)).toBe(true)
        expect(document.getSelection().toString()).toBe("hi")
    })

    test("deletes the selected range through the page", async () => {
        const editor = paragraphEditor("<p>alpha</p>")
        const text = editor.querySelector("p").firstChild
        document.getSelection().setBaseAndExtent(text, 1, text, 4)
        await expect(visual_delete(editor))
            .resolves.toMatchObject({ text: "lph", linewise: false })
        expect(editor.textContent).toBe("aa")
    })

    test("yanks the selected text and collapses to its start", () => {
        const editor = paragraphEditor("<p>alpha</p>")
        const text = editor.querySelector("p").firstChild
        document.getSelection().setBaseAndExtent(text, 0, text, 3)
        expect(visual_yank(editor)).toBe("alp")
        expect(document.getSelection().isCollapsed).toBe(true)
        expect(document.getSelection().focusOffset).toBe(0)
    })

    test("deselects to the focus end", () => {
        const editor = paragraphEditor("<p>alpha</p>")
        const text = editor.querySelector("p").firstChild
        document.getSelection().setBaseAndExtent(text, 0, text, 3)
        expect(visual_deselect(editor)).toBe(true)
        expect(document.getSelection().focusNode).toBe(text)
        expect(document.getSelection().focusOffset).toBe(3)
    })

    test("put replaces the selected range", () => {
        const editor = paragraphEditor("<p>alpha</p>")
        const text = editor.querySelector("p").firstChild
        document.getSelection().setBaseAndExtent(text, 1, text, 2)
        expect(visual_put(editor, "X")).toBe(true)
        expect(editor.textContent).toBe("aXpha")
    })

    test("line mode selects and yanks whole blocks", () => {
        const editor = paragraphEditor("<p>one</p><p>two</p><p>three</p>")
        const blocks = editor.querySelectorAll("p")
        caretAt(blocks[1].firstChild, 1)
        expect(visual_line_start(editor)).toBe(true)
        expect(document.getSelection().toString()).toContain("two")

        expect(visual_line_next(editor)).toBe(true)
        expect(document.getSelection().toString()).toContain("three")
        expect(visual_line_yank(editor)).toBe("two\nthree\n")
        expect(document.getSelection().isCollapsed).toBe(true)
        expect(document.getSelection().focusNode).toBe(blocks[1].firstChild)
        expect(document.getSelection().focusOffset).toBe(0)
    })

    test("V extends a rich-text character selection to whole blocks", () => {
        const editor = paragraphEditor("<p>one</p><p>two</p><p>three</p>")
        const blocks = editor.querySelectorAll("p")
        document.getSelection().setBaseAndExtent(
            blocks[0].firstChild, 1, blocks[1].firstChild, 2)
        expect(visual_line_start(editor)).toBe(true)
        const text = document.getSelection().toString()
        expect(text).toContain("one")
        expect(text).toContain("two")
        expect(text).not.toContain("three")
    })

    test("V maps an element-level anchor onto its block's line", () => {
        const editor = paragraphEditor(
            "<p><strong>one</strong> two</p><p>three</p>")
        const blocks = editor.querySelectorAll("p")
        const strong = editor.querySelector("strong")
        document.getSelection().setBaseAndExtent(
            strong, 1, blocks[1].firstChild, 2)
        expect(visual_line_start(editor)).toBe(true)
        const text = document.getSelection().toString()
        expect(text).toContain("one")
        expect(text).toContain("two")
        expect(text).toContain("three")
    })

    test("v returns rich-text lines to a characterwise selection", () => {
        const editor = paragraphEditor("<p>one</p><p>two</p><p>three</p>")
        const blocks = editor.querySelectorAll("p")
        caretAt(blocks[1].firstChild, 1)
        expect(visual_line_start(editor)).toBe(true)
        expect(visual_line_next(editor)).toBe(true)
        expect(visual_line_to_char(editor)).toBe(true)
        const range = document.getSelection().getRangeAt(0)
        expect(document.getSelection().isCollapsed).toBe(false)
        expect(range.startContainer).toBe(blocks[1].firstChild)
        expect(range.startOffset).toBe(0)
        expect(range.endContainer).toBe(blocks[2].firstChild)
        expect(range.endOffset).toBe("three".length)
    })

    test("line deselect collapses into the focus block", () => {
        const editor = paragraphEditor("<p>one</p><p>two</p>")
        const blocks = editor.querySelectorAll("p")
        caretAt(blocks[0].firstChild, 1)
        visual_line_start(editor)
        visual_line_next(editor)
        expect(visual_line_deselect(editor)).toBe(true)
        expect(document.getSelection().focusNode).toBe(blocks[1].firstChild)
        expect(document.getSelection().focusOffset).toBe(0)
    })

    test("line mode resolves the editor that actually holds the caret", () => {
        document.body.innerHTML =
            '<div contenteditable="true" id="first"><p>alpha</p></div>' +
            '<div contenteditable="true" id="second"><p>beta</p><p>gamma</p></div>'
        const first = document.getElementById("first")
        const second = document.getElementById("second")
        caretAt(second.querySelector("p").firstChild, 1)
        expect(visual_line_start(first)).toBe(true)
        expect(document.getSelection().toString()).toContain("beta")
        const otherTarget = document.createElement("div")
        document.body.append(otherTarget)
        expect(visual_line_next(otherTarget)).toBe(true)
        expect(document.getSelection().toString()).toContain("gamma")
    })

    test("line mode falls back to direct editor text outside leaf blocks", () => {
        document.body.innerHTML =
            '<div contenteditable="true" id="editor">a long wrapped line<div></div></div>'
        const editor = document.getElementById("editor")
        const text = editor.firstChild as Text
        caretAt(text, 5)
        expect(visual_line_start(editor)).toBe(true)
        expect(document.getSelection().toString()).toContain("a long wrapped line")
    })

    test("line mode spans Notion's rendered blocks", () => {
        document.body.innerHTML =
            '<div data-block-id="a"><div contenteditable="true" ' +
            'data-content-editable-leaf="true" id="a">one</div></div>' +
            '<div data-block-id="b"><div contenteditable="true" ' +
            'data-content-editable-leaf="true" id="b">two two</div></div>'
        const first = document.getElementById("a")
        caretAt(first.firstChild, 1)
        expect(visual_line_start(first)).toBe(true)
        const range = document.getSelection().getRangeAt(0)
        expect(range.startContainer.nodeType).toBe(Node.TEXT_NODE)
        expect(range.endContainer.nodeType).toBe(Node.TEXT_NODE)
        expect(document.getSelection().toString()).toContain("one")
        expect(document.getSelection().toString()).not.toContain("two")
        expect(visual_line_next(first)).toBe(true)
        expect(document.getSelection().toString()).toContain("one")
        expect(document.getSelection().toString()).toContain("two two")
    })

    test("V spans Notion leaves from the anchor's block", () => {
        document.body.innerHTML =
            '<div data-block-id="a"><div contenteditable="true" ' +
            'data-content-editable-leaf="true" id="a">one</div></div>' +
            '<div data-block-id="b"><div contenteditable="true" ' +
            'data-content-editable-leaf="true" id="b">two two</div></div>' +
            '<div data-block-id="c"><div contenteditable="true" ' +
            'data-content-editable-leaf="true" id="c">three</div></div>'
        const first = document.getElementById("a")
        const second = document.getElementById("b")
        document.getSelection().setBaseAndExtent(
            first.firstChild, 1, second.firstChild, 2)
        expect(visual_line_start(first)).toBe(true)
        const text = document.getSelection().toString()
        expect(text).toContain("one")
        expect(text).toContain("two two")
        expect(text).not.toContain("three")
    })

    test("line mode splits hard breaks and block boundaries", () => {
        const editor = paragraphEditor(
            "<p><strong>8. Testing Notes</strong><br>Create, edit and delete rows.</p>" +
            "<p>Spike: LH-20359</p>",
        )
        const heading = editor.querySelector("strong").firstChild
        caretAt(heading, 2)
        expect(visual_line_start(editor)).toBe(true)
        expect(document.getSelection().toString()).toContain("8. Testing Notes")
        expect(document.getSelection().toString()).not.toContain("Create")

        expect(visual_line_next(editor)).toBe(true)
        expect(document.getSelection().toString()).toContain("8. Testing Notes")
        expect(document.getSelection().toString()).toContain("Create, edit and delete rows.")

        expect(visual_line_next(editor)).toBe(true)
        expect(document.getSelection().toString()).toContain("Spike: LH-20359")

        expect(visual_line_yank(editor))
            .toBe("8. Testing Notes\nCreate, edit and delete rows.\nSpike: LH-20359\n")
    })

    test("ip stops at the web paragraph boundary", () => {
        const editor = paragraphEditor(
            "<p><strong>8. Testing Notes</strong><br>Create, edit and delete rows.</p>" +
            "<p>Spike: LH-20359</p>",
        )
        caretAt(editor.querySelector("strong").firstChild, 2)
        expect(visual_inside_paragraph(editor)).toBe(true)
        const inside = document.getSelection().toString()
        expect(inside).toContain("8. Testing Notes")
        expect(inside).toContain("Create, edit and delete rows.")
        expect(inside).not.toContain("Spike")

        caretAt(editor.querySelectorAll("p")[1].firstChild, 2)
        expect(visual_inside_paragraph(editor)).toBe(true)
        expect(document.getSelection().toString()).toBe("Spike: LH-20359")
    })

    test("ip and ap split one block at blank lines", () => {
        const editor = paragraphEditor("<p>one<br>two<br><br>three<br>four</p>")
        caretAt(editor.querySelector("p").childNodes[2] as Text, 1)
        expect(visual_inside_paragraph(editor)).toBe(true)
        const inside = document.getSelection().toString()
        expect(inside).toContain("one")
        expect(inside).toContain("two")
        expect(inside).not.toContain("three")

        expect(visual_around_paragraph(editor)).toBe(true)
        const around = document.getSelection().toString()
        expect(around).toContain("one")
        expect(around).toContain("two")
        expect(around).not.toContain("three")
    })

    test("line change empties one hard-break line and keeps its break", async () => {
        const editor = paragraphEditor("<p>one<br>two<br>three</p>")
        const two = editor.querySelector("p").childNodes[2] as Text
        caretAt(two, 1)
        expect(visual_line_start(editor)).toBe(true)
        await expect(visual_line_change(editor))
            .resolves.toMatchObject({ text: "two\n", linewise: true })
        expect(editor.querySelector("p").innerHTML).toBe("one<br><br>three")
    })

    test("line change drops an emptied inline mark so replacement is plain",
        async () => {
            const editor = paragraphEditor("<p><strong>alpha</strong></p>")
            caretAt(editor.querySelector("strong").firstChild!, 2)
            expect(visual_line_start(editor)).toBe(true)
            await expect(visual_line_change(editor))
                .resolves.toMatchObject({ text: "alpha\n", linewise: true })
            expect(editor.querySelector("p").innerHTML).toBe("")
        })

    test("line delete removes the selected block and reports it linewise", async () => {
        const editor = paragraphEditor("<p>one</p><p>two</p>")
        const second = editor.querySelectorAll("p")[1]
        caretAt(second.firstChild, 1)
        expect(visual_line_start(editor)).toBe(true)
        await expect(visual_line_delete(editor))
            .resolves.toMatchObject({ text: "two\n", linewise: true })
        expect(editor.textContent).toBe("one")
    })
})

describe("key-only sites (Docs accessibility mirror)", () => {
    function docsMirror(markup: string): { doc: Document; mirror: HTMLElement } {
        const frame = document.createElement("iframe")
        frame.className = "docs-texteventtarget-iframe"
        document.body.append(frame)
        const doc = frame.contentDocument as Document
        doc.body.innerHTML = markup
        const mirror = doc.querySelector<HTMLElement>('[contenteditable="true"]')!
        // The Docs mirror is contenteditable in its own frame's realm.
        Object.defineProperty(mirror, "isContentEditable", {
            configurable: true,
            get: () => true,
        })
        return { doc, mirror }
    }

    function placeCaret(doc: Document, node: Node, offset: number): void {
        const range = doc.createRange()
        range.setStart(node, offset)
        range.collapse(true)
        const selection = doc.getSelection()!
        selection.removeAllRanges()
        selection.addRange(range)
    }

    function range(doc: Document): Range {
        return doc.getSelection()!.getRangeAt(0)
    }

    test("V selects the line with text-level endpoints", () => {
        const { doc, mirror } = docsMirror(
            '<div contenteditable="true" id="mirror">alpha beta</div>',
        )
        placeCaret(doc, mirror.firstChild!, 3)
        expect(visual_line_start(mirror)).toBe(true)
        const selected = range(doc)
        expect(selected.startContainer.nodeType).toBe(Node.TEXT_NODE)
        expect(selected.endContainer.nodeType).toBe(Node.TEXT_NODE)
        expect(selected.toString()).toBe("alpha beta")
    })

    test("V keeps break and block boundaries in text nodes", () => {
        const { doc, mirror } = docsMirror(
            '<div contenteditable="true" id="mirror"><p>alpha beta</p></div>',
        )
        placeCaret(doc, mirror.querySelector("p").firstChild!, 3)
        expect(visual_line_start(mirror)).toBe(true)
        const selected = range(doc)
        expect(selected.startContainer.nodeType).toBe(Node.TEXT_NODE)
        expect(selected.endContainer.nodeType).toBe(Node.TEXT_NODE)
        expect(selected.toString()).toBe("alpha beta")
    })

    test("V and j stay in text across hard breaks", () => {
        const { doc, mirror } = docsMirror(
            '<div contenteditable="true" id="mirror">alpha beta<br>second line</div>',
        )
        placeCaret(doc, mirror.firstChild!, 3)
        expect(visual_line_start(mirror)).toBe(true)
        let selected = range(doc)
        expect(selected.startContainer.nodeType).toBe(Node.TEXT_NODE)
        expect(selected.endContainer.nodeType).toBe(Node.TEXT_NODE)
        expect(selected.toString()).toBe("alpha beta")

        expect(visual_line_next(mirror)).toBe(true)
        selected = range(doc)
        expect(selected.startContainer.nodeType).toBe(Node.TEXT_NODE)
        expect(selected.endContainer.nodeType).toBe(Node.TEXT_NODE)
        expect(selected.toString()).toContain("second line")
    })

    test("deselect and yank collapse into a text caret", () => {
        const { doc, mirror } = docsMirror(
            '<div contenteditable="true" id="mirror">alpha<br>beta</div>',
        )
        placeCaret(doc, mirror.firstChild!, 2)
        expect(visual_line_start(mirror)).toBe(true)
        expect(visual_line_deselect(mirror)).toBe(true)
        expect(range(doc).collapsed).toBe(true)
        expect(range(doc).startContainer.nodeType).toBe(Node.TEXT_NODE)

        placeCaret(doc, mirror.firstChild!, 2)
        expect(visual_line_start(mirror)).toBe(true)
        expect(visual_line_yank(mirror)).toBe("alpha\n")
        expect(range(doc).collapsed).toBe(true)
        expect(range(doc).startContainer.nodeType).toBe(Node.TEXT_NODE)
    })

    test("line change selects the text rather than the block", () => {
        const { doc, mirror } = docsMirror(
            '<div contenteditable="true" id="mirror"><p>alpha beta</p></div>',
        )
        placeCaret(doc, mirror.querySelector("p").firstChild!, 3)
        const ranges: Range[] = []
        Object.defineProperty(doc, "execCommand", {
            configurable: true,
            value: () => {
                ranges.push(range(doc).cloneRange())
                return true
            },
        })
        expect(visual_line_start(mirror)).toBe(true)
        expect(visual_line_change(mirror))
            .toMatchObject({ text: "alpha beta\n", linewise: true })
        expect(ranges).toHaveLength(1)
        expect(ranges[0].startContainer.nodeType).toBe(Node.TEXT_NODE)
        expect(ranges[0].endContainer.nodeType).toBe(Node.TEXT_NODE)
        expect(ranges[0].toString()).toBe("alpha beta")
    })

    test("ip selects the paragraph with text-level endpoints", () => {
        const { doc, mirror } = docsMirror(
            '<div contenteditable="true" id="mirror"><p>alpha<br>beta</p></div>',
        )
        placeCaret(doc, mirror.querySelector("p").firstChild!, 2)
        expect(visual_inside_paragraph(mirror)).toBe(true)
        const selected = range(doc)
        expect(selected.startContainer.nodeType).toBe(Node.TEXT_NODE)
        expect(selected.endContainer.nodeType).toBe(Node.TEXT_NODE)
        expect(selected.toString()).toContain("alpha")
        expect(selected.toString()).toContain("beta")
    })
})
