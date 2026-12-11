import {
    change_line,
    delete_line,
    delete_to_line_end,
    delete_under_caret,
} from "../src/vim/edit"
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
import { yankWholeLine } from "../src/vim/yank"

let execCommand: jest.Mock

beforeEach(() => {
    execCommand = installExecCommand()
    installContentEditable()
    installSelectionModify()
})
afterEach(() => {
    removeExecCommand()
    removeContentEditable()
    removeSelectionModify()
    document.body.innerHTML = ""
})

describe("delete_under_caret", () => {
    test("deletes the character after the caret", () => {
        const editor = textarea("alpha")
        expect(delete_under_caret(editor))
            .toMatchObject({ text: "a", linewise: false })
        expect(editor.value).toBe("lpha")
        expect(execCommand).toHaveBeenCalledWith("insertText", false, "")
    })

    test("deletes the last character and declines at the line end", () => {
        const editor = textarea("alpha", 4)
        expect(delete_under_caret(editor))
            .toMatchObject({ text: "a", linewise: false })
        expect(editor.value).toBe("alph")

        const atEnd = textarea("alpha", 5)
        expect(delete_under_caret(atEnd)).toBe(false)
        expect(atEnd.value).toBe("alpha")
    })

    test("declines an empty editor", () => {
        const editor = textarea("")
        expect(delete_under_caret(editor)).toBe(false)
        expect(editor.value).toBe("")
    })

    test("uses the type-swap workaround for email inputs", () => {
        const input = document.createElement("input")
        input.type = "email"
        input.value = "abc"
        document.body.append(input)
        input.focus()
        expect(delete_under_caret(input))
            .toMatchObject({ text: "a", linewise: false })
        expect(input.value).toBe("bc")
        expect(input.type).toBe("email")
    })
})

describe("delete_to_line_end", () => {
    test("deletes to the line end, not the buffer end", () => {
        const editor = textarea("one\ntwo", 1)
        expect(delete_to_line_end(editor))
            .toMatchObject({ text: "ne", linewise: false })
        expect(editor.value).toBe("o\ntwo")

        const second = textarea("one\ntwo", 5)
        expect(delete_to_line_end(second))
            .toMatchObject({ text: "wo", linewise: false })
        expect(second.value).toBe("one\nt")
    })

    test("declines with the caret already at the line end", () => {
        const editor = textarea("one\ntwo", 3)
        expect(delete_to_line_end(editor)).toBe(false)
        expect(editor.value).toBe("one\ntwo")
    })

    test("restores the type of a non-text input", () => {
        const input = document.createElement("input")
        input.type = "number"
        input.value = "123"
        document.body.append(input)
        input.focus()
        expect(delete_to_line_end(input))
            .toMatchObject({ text: "123", linewise: false })
        expect(input.value).toBe("")
        expect(input.type).toBe("number")
    })
})

describe("delete_line", () => {
    test("deletes a middle line including its newline", () => {
        const editor = textarea("one\ntwo\nthree", 5)
        expect(delete_line(editor))
            .toMatchObject({ text: "two\n", linewise: true })
        expect(editor.value).toBe("one\nthree")
    })

    test("deletes the last line and the preceding newline", () => {
        const editor = textarea("one\ntwo", 5)
        expect(delete_line(editor))
            .toMatchObject({ text: "two\n", linewise: true })
        expect(editor.value).toBe("one")
    })

    test("empties a single-line textarea", () => {
        const editor = textarea("one", 1)
        expect(delete_line(editor))
            .toMatchObject({ text: "one\n", linewise: true })
        expect(editor.value).toBe("")
    })

    test("declines an input, which has no lines", () => {
        const input = document.createElement("input")
        input.value = "one"
        document.body.append(input)
        expect(delete_line(input)).toBe(false)
        expect(input.value).toBe("one")
    })

    test("uses Ace's own line removal instead of the windowed textarea", async () => {
        // Ace mirrors only the visible lines into its hidden textarea, so a
        // textarea selection cannot reach the line boundary. The policy
        // sends Ace's Ctrl+D remove-line command instead.
        document.body.innerHTML =
            '<div class="ace_editor"><textarea id="ace"></textarea></div>'
        const editor = document.getElementById("ace") as HTMLTextAreaElement
        editor.value = "alpha\n\n"
        editor.focus()
        editor.setSelectionRange(5, 5)
        const events: KeyboardEvent[] = []
        editor.addEventListener("keydown", event => {
            if (event.key !== "d" || !event.ctrlKey) return
            events.push(event as KeyboardEvent)
            event.preventDefault()
            editor.value = "beta\n\n"
        })
        await expect(delete_line(editor))
            .resolves.toMatchObject({ text: "alpha\n", linewise: true })
        expect(events).toHaveLength(1)
        expect(editor.value).toBe("beta\n\n")
        expect(execCommand).not.toHaveBeenCalled()
    })
})

describe("change_line", () => {
    test("empties the line but keeps its newline", () => {
        const editor = textarea("one\ntwo", 5)
        expect(change_line(editor))
            .toMatchObject({ text: "two\n", linewise: true })
        expect(editor.value).toBe("one\n")
    })

    test("keeps an already empty line and places the caret", () => {
        const editor = textarea("one\n", 4)
        expect(change_line(editor))
            .toMatchObject({ text: "\n", linewise: true })
        expect(editor.value).toBe("one\n")
        expect(editor.selectionStart).toBe(4)
        expect(execCommand).not.toHaveBeenCalled()
    })
})

describe("rich editors", () => {
    test("x deletes one character in a contenteditable", async () => {
        const editor = rich("<p>alpha</p>")
        caretAt(editor.querySelector("p").firstChild, 0)
        await expect(delete_under_caret(editor))
            .resolves.toMatchObject({ text: "a", linewise: false })
        expect(editor.textContent).toBe("lpha")
    })

    test("D deletes the block's line end, not the next block", async () => {
        const editor = rich("<p>alpha beta</p><p>gamma</p>")
        caretAt(editor.querySelector("p").firstChild, 2)
        await expect(delete_to_line_end(editor))
            .resolves.toMatchObject({ text: "pha beta", linewise: false })
        expect(editor.textContent).toBe("algamma")
    })

    test("cc empties the block but keeps it in place", () => {
        const editor = rich("<p>one</p><p>two</p>")
        const second = editor.querySelectorAll("p")[1]
        caretAt(second.firstChild, 1)
        expect(change_line(editor))
            .toMatchObject({ text: "two\n", linewise: true })
        expect(second.textContent).toBe("")
        expect(editor.textContent).toBe("one")
    })

    test("cc drops an emptied inline mark so the replacement is plain", () => {
        const editor = rich("<p><strong>one</strong></p>")
        caretAt(editor.querySelector("strong").firstChild, 1)
        expect(change_line(editor))
            .toMatchObject({ text: "one\n", linewise: true })
        expect(editor.querySelector("p").innerHTML).toBe("")
    })

    test("dd deletes one hard-break line, not its whole block", async () => {
        const editor = rich("<p>one<br>two<br>three</p><p>tail</p>")
        const p = editor.querySelector("p")
        const two = p.childNodes[2] as Text
        caretAt(two, 1)
        await expect(delete_line(editor))
            .resolves.toMatchObject({ text: "two\n", linewise: true })
        expect(p.innerHTML).toBe("one<br>three")
        expect(p.textContent).toBe("onethree")
        expect(editor.querySelectorAll("p")[1].textContent).toBe("tail")
    })

    test("dd on the last hard-break line keeps the preceding break out of the block", async () => {
        const editor = rich("<p>one<br>two<br>three</p>")
        const p = editor.querySelector("p")
        const three = p.childNodes[4] as Text
        caretAt(three, 1)
        await expect(delete_line(editor))
            .resolves.toMatchObject({ text: "three\n", linewise: true })
        expect(p.innerHTML).toBe("one<br>two")
    })

    test("dd on the first hard-break line leaves the rest of the block", async () => {
        const editor = rich("<p>one<br>two<br>three</p>")
        const p = editor.querySelector("p")
        caretAt(p.childNodes[0] as Text, 1)
        await expect(delete_line(editor))
            .resolves.toMatchObject({ text: "one\n", linewise: true })
        expect(p.innerHTML).toBe("two<br>three")
    })

    test("cc empties only the hard-break line and keeps the break", () => {
        const editor = rich("<p>one<br>two<br>three</p>")
        const p = editor.querySelector("p")
        caretAt(p.childNodes[2] as Text, 1)
        expect(change_line(editor))
            .toMatchObject({ text: "two\n", linewise: true })
        expect(p.innerHTML).toBe("one<br><br>three")
    })

    test("yy yanks one hard-break line with a trailing newline", () => {
        const editor = rich("<p>one<br>two<br>three</p>")
        const two = editor.querySelector("p").childNodes[2] as Text
        caretAt(two, 1)
        expect(yankWholeLine(editor)).toBe("two\n")
    })

    test("dd before a trailing placeholder line keeps the visible line", async () => {
        const zwsp = "\u200b"
        const editor = rich(
            `<p><strong>4. Visualization</strong><br>Board with data<br>` +
            `<br class="ProseMirror-trailingBreak">${zwsp}</p>`,
        )
        const p = editor.querySelector("p")
        const board = Array.from(p.childNodes)
            .find(node => node.nodeType === Node.TEXT_NODE &&
                node.textContent.includes("Board")) as Text
        caretAt(board, 3)
        await expect(delete_line(editor))
            .resolves.toMatchObject({ text: "Board with data\n", linewise: true })
        expect(p.textContent).not.toContain("Board")
        expect(p.textContent).toContain("4. Visualization")
    })
})
