import {
    open_above,
    open_below,
    put_after,
    put_before,
    putOverUnits,
    selectUnitContent,
} from "../src/vim/put"
import {
    caretAt,
    installContentEditable,
    installExecCommand,
    installSelectionModify,
    removeContentEditable,
    removeExecCommand,
    removeSelectionModify,
    rich,
    textarea,
} from "./test_helpers"

beforeEach(() => {
    installExecCommand()
    installContentEditable()
    installSelectionModify()
})
afterEach(() => {
    removeExecCommand()
    removeContentEditable()
    removeSelectionModify()
    document.getSelection()?.removeAllRanges()
    document.body.innerHTML = ""
})

describe("put_after and put_before", () => {
    test("paste charwise at the caret", () => {
        const editor = textarea("abc")
        expect(put_after(editor, "X")).toBe(true)
        expect(editor.value).toBe("Xabc")
        expect(editor.selectionStart).toBe(1)
    })

    test("charwise p and P paste at the same caret position", () => {
        for (const paste of [put_after, put_before]) {
            const editor = textarea("abc", 1)
            expect(paste(editor, "X")).toBe(true)
            expect(editor.value).toBe("aXbc")
            expect(editor.selectionStart).toBe(2)
        }
    })

    test("paste charwise at the end", () => {
        const editor = textarea("abc", 3)
        expect(put_after(editor, "X")).toBe(true)
        expect(editor.value).toBe("abcX")
    })

    test("paste charwise before the caret", () => {
        const editor = textarea("abc", 2)
        expect(put_before(editor, "X")).toBe(true)
        expect(editor.value).toBe("abXc")
        expect(editor.selectionStart).toBe(3)
    })

    test("paste a linewise register below the current line", () => {
        const editor = textarea("one\ntwo", 1)
        expect(put_after(editor, "X\n", true)).toBe(true)
        expect(editor.value).toBe("one\nX\ntwo")
    })

    test("paste a linewise register after the last line", () => {
        const editor = textarea("one\ntwo", 6)
        expect(put_after(editor, "X\n", true)).toBe(true)
        expect(editor.value).toBe("one\ntwo\nX")
    })

    test("paste a linewise register above the current line", () => {
        const editor = textarea("one\ntwo", 5)
        expect(put_before(editor, "X\n", true)).toBe(true)
        expect(editor.value).toBe("one\nX\ntwo")
    })

    test("paste a linewise register above the first line", () => {
        const editor = textarea("one\ntwo", 1)
        expect(put_before(editor, "X\n", true)).toBe(true)
        expect(editor.value).toBe("X\none\ntwo")
    })

    test("declines without register text", () => {
        const editor = textarea("abc")
        expect(put_after(editor)).toBe(false)
        expect(editor.value).toBe("abc")
    })
})

describe("open lines", () => {
    test("open below in the middle of the buffer", () => {
        const editor = textarea("one\ntwo", 1)
        expect(open_below(editor)).toBe(true)
        expect(editor.value).toBe("one\n\ntwo")
        expect(editor.selectionStart).toBe(4)
    })

    test("open below at the end of the buffer", () => {
        const editor = textarea("one\ntwo", 6)
        expect(open_below(editor)).toBe(true)
        expect(editor.value).toBe("one\ntwo\n")
        expect(editor.selectionStart).toBe(8)
    })

    test("open above in the middle of the buffer", () => {
        const editor = textarea("one\ntwo", 5)
        expect(open_above(editor)).toBe(true)
        expect(editor.value).toBe("one\n\ntwo")
        expect(editor.selectionStart).toBe(4)
    })

    test("open above the first line", () => {
        const editor = textarea("one\ntwo", 1)
        expect(open_above(editor)).toBe(true)
        expect(editor.value).toBe("\none\ntwo")
        expect(editor.selectionStart).toBe(0)
    })

    test("declines an input, which has no logical lines", () => {
        const input = document.createElement("input")
        input.value = "one"
        document.body.append(input)
        input.focus()
        expect(open_below(input)).toBe(false)
        expect(input.value).toBe("one")
    })
})

describe("selectUnitContent", () => {
    test("selects a rich block's text without its neighbours", () => {
        const editor = rich("<p>alpha</p><p>beta</p>")
        selectUnitContent(editor, editor.querySelector("p"))
        expect(document.getSelection().toString()).toBe("alpha")
    })
})

describe("rich editors", () => {
    test("put_after inserts at the caret", () => {
        const editor = rich("<p>one</p>")
        const paragraph = editor.querySelector("p")
        caretAt(paragraph.firstChild, 1)
        expect(put_after(editor, "X")).toBe(true)
        expect(paragraph.textContent).toBe("oXne")
    })

    test("open_below splits a block and leaves an empty line below", async () => {
        const editor = rich("<p>one</p>")
        const paragraph = editor.querySelector("p")
        caretAt(paragraph.firstChild, 1)
        await expect(open_below(editor)).resolves.toBe(true)
        expect([...editor.children].map(child => child.textContent)).toEqual([
            "one",
            "",
        ])
    })

    test("open_above splits a block and leaves an empty line above", async () => {
        const editor = rich("<p>one</p>")
        const paragraph = editor.querySelector("p")
        caretAt(paragraph.firstChild, 1)
        await expect(open_above(editor)).resolves.toBe(true)
        expect([...editor.children].map(child => child.textContent)).toEqual([
            "",
            "one",
        ])
    })

    test("linewise put into the only unit", async () => {
        const editor = rich("<p>one</p>")
        const paragraph = editor.querySelector("p")
        caretAt(paragraph.firstChild, 1)
        await expect(
            putOverUnits(editor, "X\n", paragraph, paragraph),
        ).resolves.toBe(true)
        expect(paragraph.textContent).toBe("X")
    })
})
