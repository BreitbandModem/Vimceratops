import { blockLines } from "../src/vim/dom"
import {
    canPromoteSoftLine,
    promoteSoftLine,
} from "../src/vim/soft_line"
import { settings } from "../src/settings"
import {
    caretAt,
    installContentEditable,
    installExecCommand,
    removeContentEditable,
    removeExecCommand,
    rich,
} from "./test_helpers"

beforeEach(() => {
    installExecCommand()
    installContentEditable()
})
afterEach(() => {
    removeExecCommand()
    removeContentEditable()
    settings.openLineNewline = "soft"
    document.getSelection()?.removeAllRanges()
    document.body.innerHTML = ""
})

describe("promoting an empty soft line on Enter", () => {
    /** Simulate a page-owned editor: Backspace deletes the selection and
     * Enter splits the current block, both through the native commands. */
    function handleKeys(editor: HTMLElement): void {
        editor.addEventListener("keydown", event => {
            if (event.key === "Backspace") {
                event.preventDefault()
                document.execCommand("delete")
            } else if (event.key === "Enter") {
                event.preventDefault()
                document.execCommand("insertParagraph")
            }
        })
    }

    test("recognises a blank soft line, not a blank block", () => {
        const editor = rich("<p>one<br><br></p>")
        caretAt(editor.querySelector("p"), 2)
        expect(canPromoteSoftLine(editor)).toBe(true)

        const empty = rich("<p></p>")
        caretAt(empty.querySelector("p"), 0)
        expect(canPromoteSoftLine(empty)).toBe(false)

        const text = rich("<p>one</p>")
        caretAt(text.querySelector("p").firstChild, 1)
        expect(canPromoteSoftLine(text)).toBe(false)
    })

    test("recognises the pushed-down line below a leading soft line", () => {
        // Soft O leaves the caret on the text line after the leading break.
        const editor = rich("<p><br>one</p>")
        caretAt(editor.querySelector("p").lastChild, 0)
        expect(canPromoteSoftLine(editor)).toBe(true)
    })

    test("declines a non-collapsed selection", () => {
        const editor = rich("<p>one<br><br></p>")
        const paragraph = editor.querySelector("p")
        document.getSelection().setBaseAndExtent(paragraph, 0, paragraph, 2)
        expect(canPromoteSoftLine(editor)).toBe(false)
    })

    test("is scoped to soft open-line mode", async () => {
        const editor = rich("<p>one<br><br></p>")
        caretAt(editor.querySelector("p"), 2)
        settings.openLineNewline = "paragraph"
        expect(canPromoteSoftLine(editor)).toBe(false)
        await expect(promoteSoftLine(editor)).resolves.toBe(false)
        settings.openLineNewline = "soft"
        expect(canPromoteSoftLine(editor)).toBe(true)
    })

    test("Enter removes a trailing soft line and splits there", async () => {
        const editor = rich("<p>one<br><br></p>")
        caretAt(editor.querySelector("p"), 2)
        handleKeys(editor)
        await expect(promoteSoftLine(editor)).resolves.toBe(true)
        expect([...editor.children].map(child =>
            blockLines(child).map(line => line.text)))
            .toEqual([["one"], [""]])
    })

    test("Enter removes O's leading soft line and opens a block above", async () => {
        const editor = rich("<p><br>one</p>")
        caretAt(editor.querySelector("p").lastChild, 0)
        handleKeys(editor)
        await expect(promoteSoftLine(editor)).resolves.toBe(true)
        expect([...editor.children].map(child => child.innerHTML))
            .toEqual(["", "one"])
    })

    test("falls back to the paragraph command when the page ignores keys", async () => {
        const editor = rich("<p>one<br><br></p>")
        caretAt(editor.querySelector("p"), 2)
        await expect(promoteSoftLine(editor)).resolves.toBe(true)
        expect([...editor.children].map(child =>
            blockLines(child).map(line => line.text)))
            .toEqual([["one"], [""]])
    })

    test("recognises Notion's literal newline and sentinel", () => {
        const editor = rich("<p>one\n\u200b</p>")
        caretAt(editor.querySelector("p").firstChild, 4)
        expect(canPromoteSoftLine(editor)).toBe(true)
        const leading = rich("<p>\n\u200bone</p>")
        caretAt(leading.querySelector("p").firstChild, 1)
        expect(canPromoteSoftLine(leading)).toBe(true)
    })

    test("Enter splits Notion's trailing soft line without a blank line", async () => {
        const editor = rich("<p>one\n\u200b</p>")
        caretAt(editor.querySelector("p").firstChild, 4)
        handleKeys(editor)
        await expect(promoteSoftLine(editor)).resolves.toBe(true)
        expect([...editor.children].map(child =>
            blockLines(child).map(line => line.text)))
            .toEqual([["one"], [""]])
    })

    test("Enter splits Notion's leading soft line above", async () => {
        const editor = rich("<p>\n\u200bone</p>")
        caretAt(editor.querySelector("p").firstChild, 1)
        handleKeys(editor)
        await expect(promoteSoftLine(editor)).resolves.toBe(true)
        expect([...editor.children].map(child =>
            blockLines(child).map(line => line.text)))
            .toEqual([[""], ["one"]])
        // O's opened line is the empty block above the pushed-down text.
        expect(editor.children[0].contains(document.getSelection().focusNode))
            .toBe(true)
    })
})
