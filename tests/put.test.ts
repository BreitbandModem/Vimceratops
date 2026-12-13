import {
    openAboveElement as open_above,
    openBelowElement as open_below,
    putAfterElement as put_after,
    putBeforeElement as put_before,
    putOverUnits,
    selectUnitContent,
    waitForEdit,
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
import { blockLines } from "../src/vim/dom"
import { settings } from "../src/settings"

beforeEach(() => {
    installExecCommand()
    installContentEditable()
    installSelectionModify()
})
afterEach(() => {
    removeExecCommand()
    removeContentEditable()
    removeSelectionModify()
    settings.openLineNewline = "soft"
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

    test("opens a rich line a framework renders on a later task", async () => {
        // Slate-style: the native paragraph command reports false and the
        // framework renders the new block after the current task.
        const editor = rich("<p>one</p>")
        editor.focus()
        const text = editor.querySelector("p")!.firstChild as Text
        caretAt(text, 1)
        let opened: HTMLElement | null = null
        const execCommand = jest.fn(
            (command: string, _showUI?: boolean, value = "") => {
                if (command === "insertParagraph") {
                    setTimeout(() => {
                        opened = document.createElement("p")
                        editor.querySelector("p")!.after(opened)
                        caretAt(opened, 0)
                    }, 0)
                    return false
                }
                if (command === "insertText" && opened) {
                    opened.textContent = value
                    return true
                }
                return false
            },
        )
        Object.defineProperty(document, "execCommand", {
            configurable: true,
            writable: true,
            value: execCommand,
        })

        expect(await put_after(editor, "two\n", true)).toBe(true)
        expect(editor.textContent).toBe("onetwo")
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

    test("open_below splits a paragraph when the page ignores the key", async () => {
        const editor = rich("<p>one</p>")
        const paragraph = editor.querySelector("p")
        caretAt(paragraph.firstChild, 1)
        await expect(open_below(editor)).resolves.toBe(true)
        expect([...editor.children].map(child => child.textContent)).toEqual([
            "one",
            "",
        ])
    })

    test("open_above splits a paragraph when the page ignores the key", async () => {
        const editor = rich("<p>one</p>")
        const paragraph = editor.querySelector("p")
        caretAt(paragraph.firstChild, 1)
        await expect(open_above(editor)).resolves.toBe(true)
        expect([...editor.children].map(child => child.textContent)).toEqual([
            "",
            "one",
        ])
    })

    test("opens a line at a soft line inside a block", async () => {
        const editor = rich("<p>one<br>two</p>")
        const paragraph = editor.querySelector("p")
        caretAt(paragraph.firstChild, 1)
        await expect(open_below(editor)).resolves.toBe(true)
        expect(blockLines(paragraph).map(line => line.text)).toEqual([
            "one",
            "",
            "two",
        ])
    })

    test("sends Shift+Enter to a page-owned editor and accepts its soft break", async () => {
        const editor = rich("<p>one</p>")
        const paragraph = editor.querySelector("p")
        const seen: string[] = []
        editor.addEventListener("keydown", event => {
            seen.push(`${event.key}:${event.shiftKey}`)
            if (event.key !== "Enter") return
            event.preventDefault()
            document.execCommand("insertLineBreak")
        })
        caretAt(paragraph.firstChild, 1)
        await expect(open_below(editor)).resolves.toBe(true)
        expect(seen).toContain("Enter:true")
        expect(blockLines(paragraph).map(line => line.text)).toEqual([
            "one",
            "",
        ])
    })

    test("sends plain Enter to a paragraph-mode editor", async () => {
        settings.openLineNewline = "paragraph"
        const editor = rich("<p>one</p>")
        const paragraph = editor.querySelector("p")
        const seen: string[] = []
        editor.addEventListener("keydown", event => {
            seen.push(`${event.key}:${event.shiftKey}`)
            if (event.key !== "Enter") return
            event.preventDefault()
            document.execCommand("insertParagraph")
        })
        caretAt(paragraph.firstChild, 1)
        await expect(open_below(editor)).resolves.toBe(true)
        expect(seen).toContain("Enter:false")
        expect([...editor.children].map(child => child.textContent)).toEqual([
            "one",
            "",
        ])
    })

    test("declines when the page clears the editor instead of opening a line", async () => {
        const editor = rich("<p>one</p>")
        const paragraph = editor.querySelector("p")
        editor.addEventListener("keydown", event => {
            if (event.key !== "Enter") return
            event.preventDefault()
            editor.replaceChildren()
        })
        caretAt(paragraph.firstChild, 1)
        await expect(open_below(editor)).resolves.toBe(false)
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

describe("waitForEdit settle signal", () => {
    test("resolves on the page's first mutation, inside the guard", async () => {
        const editor = rich("<p>one</p>")
        const html = editor.innerHTML
        setTimeout(() => {
            editor.innerHTML = "<p>done</p>"
        }, 15)
        const started = Date.now()
        await expect(waitForEdit(editor, html, true, 1000)).resolves.toBe(true)
        expect(Date.now() - started).toBeLessThan(500)
        expect(editor.innerHTML).toBe("<p>done</p>")
    })

    test("an unchanged page resolves at the deadline with the polling verdict", async () => {
        const editor = rich("<p>one</p>")
        const html = editor.innerHTML
        const started = Date.now()
        await expect(waitForEdit(editor, html, true, 40)).resolves.toBe(false)
        expect(Date.now() - started).toBeGreaterThanOrEqual(30)
        expect(editor.innerHTML).toBe(html)
    })

    test("a descendant decorator change is an innerHTML change, as polling saw it", async () => {
        const editor = rich("<p><strong>one</strong></p>")
        const html = editor.innerHTML
        setTimeout(() => {
            editor.querySelector("strong").setAttribute("data-decorator", "on")
        }, 10)
        const started = Date.now()
        await expect(waitForEdit(editor, html, true, 1000)).resolves.toBe(true)
        expect(Date.now() - started).toBeLessThan(500)
        expect(editor.innerHTML).toContain('data-decorator="on"')
    })

    test("a mutation that reverts fires the signal but keeps the unchanged verdict", async () => {
        const editor = rich("<p>one</p>")
        const html = editor.innerHTML
        setTimeout(() => {
            editor.innerHTML = "<p>reverted</p>"
            editor.innerHTML = html
        }, 10)
        const started = Date.now()
        // Recorded divergence: polling would have waited out the guard for a
        // difference that survived; the signal ends the wait on the handler's
        // mutation, and the state check keeps the verdict false.
        await expect(waitForEdit(editor, html, true, 500)).resolves.toBe(false)
        expect(Date.now() - started).toBeLessThan(200)
        expect(editor.innerHTML).toBe(html)
    })

    test("settleMs 0 keeps the page-turn check and arms no observer", async () => {
        const editor = rich("<p>one</p>")
        const html = editor.innerHTML
        const Original = globalThis.MutationObserver
        const observer = jest.fn(() => {
            throw new Error("settleMs 0 must not arm an observer")
        })
        Object.defineProperty(globalThis, "MutationObserver", {
            configurable: true,
            writable: true,
            value: observer,
        })
        let late = false
        const timer = setTimeout(() => {
            late = true
            editor.innerHTML = "<p>late</p>"
        }, 200)
        try {
            // Cancelled with no mutation: the original two page turns, then
            // false. The late commit is outside that window and not awaited.
            await expect(waitForEdit(editor, html, true, 0)).resolves.toBe(false)
            expect(late).toBe(false)
            expect(observer).not.toHaveBeenCalled()
            expect(editor.innerHTML).toBe(html)
        } finally {
            clearTimeout(timer)
            Object.defineProperty(globalThis, "MutationObserver", {
                configurable: true,
                writable: true,
                value: Original,
            })
        }
    })

    test("settleMs 0 accepts a mutation on the first page turn", async () => {
        const editor = rich("<p>one</p>")
        const html = editor.innerHTML
        editor.innerHTML = "<p>changed</p>"
        await expect(waitForEdit(editor, html, true, 0)).resolves.toBe(true)
    })
})
