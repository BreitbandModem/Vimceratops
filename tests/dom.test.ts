import {
    blockBoundary,
    blockCaret,
    blockCaretAt,
    blockParagraphTarget,
    buildBlockText,
    caretEditor,
    deleteRichSelection,
    dispatchSyntheticBeforeInput,
    dispatchSyntheticKey,
    editorBlocks,
    editorLines,
    editorParagraphs,
    editorText,
    globalOffset,
    lineBreakBounds,
    lineCaretAt,
    lineContentStart,
    lineIndexAt,
    lineUnitFor,
} from "../src/vim/dom"

function editor(markup: string): HTMLElement {
    document.body.innerHTML = `<div contenteditable="true" id="editor">${markup}</div>`
    return document.getElementById("editor")
}

function caretAt(node: Node, offset: number) {
    const range = document.createRange()
    range.setStart(node, offset)
    range.collapse(true)
    const selection = document.getSelection()
    selection.removeAllRanges()
    selection.addRange(range)
}

afterEach(() => {
    document.getSelection()?.removeAllRanges()
    document.body.innerHTML = ""
})

describe("non-editable chrome and inline atoms", () => {
    /** A Datadog-style pill bar: one line whose inline pill carries a
     * non-editable remove control. */
    function pillBar(): HTMLElement {
        document.body.innerHTML =
            '<div contenteditable="true" id="editor">alpha ' +
            '<span role="listitem"><span class="value">beta</span>' +
            '<span class="joiner">\u2060</span>' +
            '<span contenteditable="false" role="button">\u00d7</span></span>' +
            ' gamma<div contenteditable="false" role="button">\u00d7</div></div>'
        return document.getElementById("editor")
    }

    test("editorBlocks ignores non-editable chrome", () => {
        const e = pillBar()
        expect(editorBlocks(e)).toEqual([e])

        const nested = editor(
            '<p>one</p><div contenteditable="false"><div>chrome</div></div>',
        )
        expect(editorBlocks(nested)).toEqual([nested.querySelector("p")])

        // An editable island inside a non-editable wrapper stays editable.
        const island = editor(
            '<div contenteditable="false"><p contenteditable="true">editable</p></div>',
        )
        const leaf = island.querySelector("p")
        expect(editorBlocks(island)).toEqual([leaf])
        expect(buildBlockText(leaf).text).toBe("editable")
    })

    test("buildBlockText skips chrome and word joiners", () => {
        const e = pillBar()
        const model = buildBlockText(e)
        expect(model.text).toBe("alpha beta gamma")
        const value = e.querySelector(".value").firstChild as Text
        caretAt(value, 2)
        expect(blockCaret(e)?.textOffset).toBe(8)
    })

    test("blockBoundary stops at editable text", () => {
        const e = pillBar()
        const gamma = Array.from(e.childNodes).find(node =>
            node.nodeType === Node.TEXT_NODE && node.textContent.includes("gamma"))
        expect(blockBoundary(e, false)).toEqual([e.firstChild, 0])
        expect(blockBoundary(e, true)).toEqual([gamma, (gamma as Text).length])
    })
})

describe("blockCaret", () => {
    test("reads a caret inside a text node", () => {
        const e = editor("<p>alpha beta</p><p>gamma</p>")
        const p1 = e.querySelector("p")
        caretAt(p1.firstChild, 3)
        const model = blockCaret(e)
        expect(model?.block).toBe(p1)
        expect(model?.text).toBe("alpha beta")
        expect(model?.textOffset).toBe(3)
    })

    test("reads through inline formatting and hard breaks", () => {
        let e = editor("<p>ab<strong>cd</strong>ef</p>")
        caretAt(e.querySelector("strong").firstChild, 1)
        expect(blockCaret(e)?.text).toBe("abcdef")
        expect(blockCaret(e)?.textOffset).toBe(3)

        e = editor("<p>a<br>b</p>")
        caretAt(e.querySelector("p").lastChild, 0)
        expect(blockCaret(e)?.text).toBe("a\nb")
        expect(blockCaret(e)?.textOffset).toBe(2)
    })

    test("maps a host-anchored selection onto the adjacent block", () => {
        const e = editor("<p>alpha beta</p><p>gamma</p>")
        const [p1, p2] = e.querySelectorAll("p")

        caretAt(e, 0)
        expect(blockCaret(e)?.block).toBe(p1)
        expect(blockCaret(e)?.textOffset).toBe(0)

        caretAt(e, 1)
        expect(blockCaret(e)?.block).toBe(p2)
        expect(blockCaret(e)?.textOffset).toBe(0)

        caretAt(e, 2)
        expect(blockCaret(e)?.block).toBe(p2)
        expect(blockCaret(e)?.textOffset).toBe(5)
    })

    test("declines a caret outside the editor", () => {
        const e = editor("<p>alpha</p>")
        document.body.insertAdjacentHTML("beforeend", "<p id='outside'>out</p>")
        caretAt(document.getElementById("outside").firstChild, 0)
        expect(blockCaret(e)).toBeNull()
    })
})

describe("blockCaretAt", () => {
    test("reads an arbitrary DOM point, such as a range start", () => {
        const e = editor("<p>alpha</p><p>gamma</p>")
        const [p1, p2] = e.querySelectorAll("p")

        const start = blockCaretAt(e, p1.firstChild, 2)
        expect(start?.block).toBe(p1)
        expect(start?.textOffset).toBe(2)

        const end = blockCaretAt(e, p2.firstChild, 3)
        expect(end?.block).toBe(p2)
        expect(end?.textOffset).toBe(3)

        expect(blockCaretAt(e, document.body, 0)).toBeNull()
    })
})

describe("editorText and globalOffset", () => {
    test("joins block texts with newlines and records their starts", () => {
        const e = editor("<p>alpha beta</p><p>gamma</p>")
        const global = editorText(e)
        expect(global.text).toBe("alpha beta\ngamma\n")
        expect(global.blockStarts).toEqual([0, 11])
    })

    test("maps DOM points and host offsets into the whole text", () => {
        const e = editor("<p>alpha beta</p><p>gamma</p>")
        const global = editorText(e)
        const p2 = e.querySelectorAll("p")[1]
        expect(globalOffset(e, global, p2.firstChild, 2)).toBe(13)
        expect(globalOffset(e, global, e, 1)).toBe(11)
        expect(globalOffset(e, global, document.body, 0)).toBeNull()
    })
})

describe("beforeinput delegation", () => {
    test("dispatchSyntheticBeforeInput reports a canceling handler", () => {
        if (typeof InputEvent === "undefined") return
        const e = editor("<p>alpha</p>")
        let inputType: string | undefined
        e.addEventListener("beforeinput", (event: InputEvent) => {
            inputType = event.inputType
            event.preventDefault()
        })
        expect(dispatchSyntheticBeforeInput(e)).toBe(true)
        expect(inputType).toBe("deleteContentBackward")
    })

    test("deleteRichSelection delegates to a beforeinput-only page", async () => {
        if (typeof InputEvent === "undefined") return
        const e = editor("<p>alpha</p>")
        caretAt(e.querySelector("p").firstChild, 1)
        e.addEventListener("beforeinput", event => {
            event.preventDefault()
            e.innerHTML = "<p>lpha</p>"
        })
        const native = jest.fn(() => true)
        await expect(deleteRichSelection(e, native)).resolves.toBe(true)
        expect(native).not.toHaveBeenCalled()
    })

    test("a consumed key with no edit falls through to the native delete", async () => {
        if (typeof InputEvent === "undefined") return
        const e = editor("<p>alpha</p>")
        caretAt(e.querySelector("p").firstChild, 0)
        // A token editor may cancel a selection delete that covers a whole
        // token without changing the DOM.
        e.addEventListener("keydown", event => event.preventDefault())
        e.addEventListener("beforeinput", event => event.preventDefault())
        const native = jest.fn(() => {
            e.innerHTML = "<p>lpha</p>"
            return true
        })
        await expect(deleteRichSelection(e, native)).resolves.toBe(true)
        expect(native).toHaveBeenCalledTimes(1)
        expect(e.innerHTML).toBe("<p>lpha</p>")
    })
})

test("deleteRichSelection waits for a later task even without a site settle", async () => {
    if (typeof InputEvent === "undefined") return
    const e = editor("<p>alpha</p>")
    caretAt(e.querySelector("p").firstChild, 1)
    e.addEventListener("keydown", event => {
        if ((event as KeyboardEvent).key !== "Backspace") return
        event.preventDefault()
        setTimeout(() => { e.innerHTML = "<p>lpha</p>" }, 30)
    })
    const native = jest.fn(() => false)
    await expect(deleteRichSelection(e, native)).resolves.toBe(true)
    expect(native).not.toHaveBeenCalled()
    expect(e.innerHTML).toBe("<p>lpha</p>")
})

describe("settle signal at deleteRichSelection", () => {
    /** A page that consumes the delete key and then commits itself. */
    function consumingPage(e: HTMLElement, commit: () => void): void {
        e.addEventListener("keydown", event => {
            if ((event as KeyboardEvent).key !== "Backspace") return
            event.preventDefault()
            commit()
        })
    }

    test("an async commit ends the wait on its mutation, inside the guard", async () => {
        if (typeof InputEvent === "undefined") return
        const e = editor("<p>alpha</p>")
        caretAt(e.querySelector("p").firstChild, 1)
        consumingPage(e, () => {
            setTimeout(() => {
                e.innerHTML = "<p>lpha</p>"
            }, 15)
        })
        const native = jest.fn(() => false)
        const started = Date.now()
        await expect(deleteRichSelection(e, native, 1000)).resolves.toBe(true)
        expect(Date.now() - started).toBeLessThan(500)
        expect(native).not.toHaveBeenCalled()
        expect(e.innerHTML).toBe("<p>lpha</p>")
    })

    test("an unchanged page resolves at the deadline with the polling verdict", async () => {
        if (typeof InputEvent === "undefined") return
        const e = editor("<p>alpha</p>")
        caretAt(e.querySelector("p").firstChild, 1)
        consumingPage(e, () => {})
        const native = jest.fn(() => false)
        const started = Date.now()
        await expect(deleteRichSelection(e, native, 40)).resolves.toBe(false)
        expect(Date.now() - started).toBeGreaterThanOrEqual(30)
        expect(native).toHaveBeenCalledTimes(1)
        expect(e.innerHTML).toBe("<p>alpha</p>")
    })

    test("a descendant decorator change is an innerHTML change, as polling saw it", async () => {
        if (typeof InputEvent === "undefined") return
        const e = editor("<p><strong>alpha</strong></p>")
        caretAt(e.querySelector("strong").firstChild, 1)
        consumingPage(e, () => {
            setTimeout(() => {
                e.querySelector("strong").setAttribute("data-decorator", "on")
            }, 10)
        })
        const native = jest.fn(() => false)
        const started = Date.now()
        await expect(deleteRichSelection(e, native, 1000)).resolves.toBe(true)
        expect(Date.now() - started).toBeLessThan(500)
        expect(native).not.toHaveBeenCalled()
        expect(e.innerHTML).toContain('data-decorator="on"')
    })

    test("a host-only attribute change is not a commit", async () => {
        if (typeof InputEvent === "undefined") return
        const e = editor("<p>alpha</p>")
        caretAt(e.querySelector("p").firstChild, 1)
        consumingPage(e, () => {
            setTimeout(() => e.setAttribute("data-decorator", "on"), 5)
        })
        const native = jest.fn(() => false)
        const started = Date.now()
        // e.innerHTML never serialises the host's own attributes, so the
        // polling loop could not see this either: the wait runs to the guard.
        await expect(deleteRichSelection(e, native, 40)).resolves.toBe(false)
        expect(Date.now() - started).toBeGreaterThanOrEqual(30)
        expect(native).toHaveBeenCalledTimes(1)
        expect(e.getAttribute("data-decorator")).toBe("on")
    })
})


describe("multi-root synthetic key targets", () => {
    test("targets the editable leaf holding the caret, not an outer wrapper", () => {
        document.body.innerHTML =
            '<div id="host"><div contenteditable="true" ' +
            'data-content-editable-leaf="true" id="leaf">alpha</div></div>'
        const host = document.getElementById("host")!
        const leaf = document.getElementById("leaf")!
        caretAt(leaf.firstChild!, 2)
        let target: EventTarget | null = null
        leaf.addEventListener("keydown", event => {
            target = event.target
            event.preventDefault()
        })
        expect(dispatchSyntheticKey(host, "Enter")).toBe(true)
        expect(target).toBe(leaf)
    })
})

describe("dispatchSyntheticKey", () => {
    test("notifies selectionchange before the synthetic key", () => {
        const e = editor("<p>alpha</p>")
        const order: string[] = []
        const onSelectionChange = () => order.push("selectionchange")
        document.addEventListener("selectionchange", onSelectionChange)
        e.addEventListener("keydown", event => {
            order.push("keydown")
            event.preventDefault()
        })
        try {
            expect(dispatchSyntheticKey(e, "Backspace")).toBe(true)
        } finally {
            document.removeEventListener("selectionchange", onSelectionChange)
        }
        expect(order.slice(0, 2)).toEqual(["selectionchange", "keydown"])
    })

    test("sends a paired, fully-shaped key event", () => {
        const e = editor("<p>alpha</p>")
        const events: KeyboardEvent[] = []
        for (const type of ["keydown", "keyup"])
            e.addEventListener(type, event => {
                events.push(event as KeyboardEvent)
                event.preventDefault()
            })
        expect(dispatchSyntheticKey(e, "ArrowDown")).toBe(true)
        expect(events.map(event => event.type)).toEqual(["keydown", "keyup"])
        const [down, up] = events
        for (const event of [down, up]) {
            expect(event.key).toBe("ArrowDown")
            expect(event.code).toBe("ArrowDown")
            expect(event.keyCode).toBe(40)
            expect(event.which).toBe(40)
            expect(event.view).toBe(window)
            expect(event.bubbles).toBe(true)
            expect(event.cancelable).toBe(true)
        }
    })

    test("pairs modifier keydowns with the main key", () => {
        const e = editor("<p>alpha</p>")
        const events: KeyboardEvent[] = []
        for (const type of ["keydown", "keyup"])
            e.addEventListener(type, event => {
                events.push(event as KeyboardEvent)
                event.preventDefault()
            })
        dispatchSyntheticKey(e, {
            key: "ArrowRight",
            ctrlKey: true,
            shiftKey: true,
        })
        expect(events.map(event => `${event.type}:${event.key}`)).toEqual([
            "keydown:Control",
            "keydown:Shift",
            "keydown:ArrowRight",
            "keyup:ArrowRight",
            "keyup:Shift",
            "keyup:Control",
        ])
        expect(events[2].ctrlKey).toBe(true)
        expect(events[2].shiftKey).toBe(true)
    })

    test("prints keypress only for plain printable keys", () => {
        const e = editor("<p>alpha</p>")
        const types: string[] = []
        for (const type of ["keydown", "keypress", "keyup"])
            e.addEventListener(type, event => {
                types.push(event.type)
                event.preventDefault()
            })
        dispatchSyntheticKey(e, "z")
        expect(types).toEqual(["keydown", "keypress", "keyup"])
        types.length = 0
        dispatchSyntheticKey(e, { key: "z", ctrlKey: true })
        expect(types).toEqual(["keydown", "keydown", "keyup", "keyup"])
        expect(types).not.toContain("keypress")
        types.length = 0
        dispatchSyntheticKey(e, "Backspace")
        expect(types).toEqual(["keydown", "keyup"])
    })

    test("can send a single event type for keyfeed --type", () => {
        const e = editor("<p>alpha</p>")
        const types: string[] = []
        e.addEventListener("keydown", event => types.push(event.type))
        e.addEventListener("keyup", event => types.push(event.type))
        dispatchSyntheticKey(e, { key: "ArrowDown", kind: "keydown" })
        expect(types).toEqual(["keydown"])
    })
})

describe("logical lines and paragraphs", () => {
    test("splits hard breaks and block boundaries into lines", () => {
        const e = editor(
            "<p><strong>8. Testing Notes</strong><br>Create, edit and delete rows.</p>" +
            "<p>Spike: LH-20359</p>",
        )
        const lines = editorLines(e)
        expect(lines.map(line => line.text)).toEqual([
            "8. Testing Notes",
            "Create, edit and delete rows.",
            "Spike: LH-20359",
        ])
        expect(lines.map(line => line.indexInBlock)).toEqual([0, 1, 0])
        expect(lines.map(line => line.wholeBlock)).toEqual([false, false, true])

        const paragraph = editorParagraphs(lines)
        expect(paragraph).toEqual([
            { first: 0, last: 1, blank: false },
            { first: 2, last: 2, blank: false },
        ])
    })

    test("blank lines split a paragraph inside one block", () => {
        const e = editor("<p>one<br>two<br><br>three<br>four</p>")
        const lines = editorLines(e)
        expect(lines.map(line => line.text)).toEqual(["one", "two", "", "three", "four"])
        expect(editorParagraphs(lines)).toEqual([
            { first: 0, last: 1, blank: false },
            { first: 2, last: 2, blank: true },
            { first: 3, last: 4, blank: false },
        ])
    })

    test("blank blocks form one blank paragraph", () => {
        const e = editor("<p>one</p><p><br></p><p><br></p><p>two</p>")
        const lines = editorLines(e)
        expect(lines.map(line => line.text)).toEqual(["one", "", "", "two"])
        expect(editorParagraphs(lines)).toEqual([
            { first: 0, last: 0, blank: false },
            { first: 1, last: 2, blank: true },
            { first: 3, last: 3, blank: false },
        ])
    })

    test("finds the caret's line at a hard break boundary", () => {
        const e = editor("<p>ab<br>cd</p>")
        const lines = editorLines(e)
        const block = e.querySelector("p")
        expect(lineIndexAt(lines, block, 1)).toBe(0)
        expect(lineIndexAt(lines, block, 2)).toBe(0)
        expect(lineIndexAt(lines, block, 3)).toBe(1)
    })

    test("a multi-paragraph list item is not one line unit", () => {
        const e = editor("<ul><li><p>one</p><p>two</p></li></ul>")
        const [first, second] = Array.from(e.querySelectorAll("p"))
        expect(lineUnitFor(first)).toBe(first)
        expect(lineUnitFor(second)).toBe(second)
    })

    test("paragraph motions walk lines and stop at block boundaries", () => {
        const e = editor(
            "<p><strong>8. Testing Notes</strong><br>Create, edit and delete rows.</p>" +
            "<p>Spike: LH-20359</p>",
        )
        const [first, second] = Array.from(e.querySelectorAll("p"))
        const heading = first.querySelector("strong").firstChild
        caretAt(heading, 1)
        let model = blockCaret(e)
        expect(blockParagraphTarget(e, model, "forward"))
            .toEqual({ block: second, offset: 0 })
        expect(blockParagraphTarget(e, model, "backward"))
            .toEqual({ block: first, offset: 0 })

        caretAt(first.childNodes[2] as Text, 1)
        model = blockCaret(e)
        expect(blockParagraphTarget(e, model, "backward"))
            .toEqual({ block: first, offset: 0 })
        expect(blockParagraphTarget(e, model, "forward"))
            .toEqual({ block: second, offset: 0 })
    })
})

describe("line break bounds", () => {
    test("finds the break between two lines from either side", () => {
        const e = editor("<p>ab<br>cd</p>")
        const [first, second] = editorLines(e)
        const paragraph = e.querySelector("p")
        const expected = [[paragraph, 1], [paragraph, 2]]
        expect(lineBreakBounds(first, "after")).toEqual(expected)
        expect(lineBreakBounds(second, "before")).toEqual(expected)
    })

    test("finds a leading break that lineContentStart skips", () => {
        const e = editor("<p><br>cd</p>")
        const [blank, text] = editorLines(e)
        const paragraph = e.querySelector("p")
        const expected = [[paragraph, 0], [paragraph, 1]]
        expect(lineBreakBounds(blank, "after")).toEqual(expected)
        expect(lineBreakBounds(text, "before")).toEqual(expected)
    })

    test("finds the visible break before a trailing blank line", () => {
        const e = editor("<p>ab<br><br></p>")
        const [, blank] = editorLines(e)
        const paragraph = e.querySelector("p")
        expect(lineBreakBounds(blank, "before"))
            .toEqual([[paragraph, 1], [paragraph, 2]])
    })

    test("declines when the line has no neighbouring break", () => {
        const e = editor("<p>ab</p>")
        const [line] = editorLines(e)
        expect(lineBreakBounds(line, "before")).toBeNull()
        expect(lineBreakBounds(line, "after")).toBeNull()
    })

    test("finds a literal newline in a text node", () => {
        const e = editor("<p>one\ntwo</p>")
        const text = e.querySelector("p").firstChild
        const [first, second] = editorLines(e)
        expect(first.text).toBe("one")
        expect(second.text).toBe("two")
        expect(lineBreakBounds(first, "after")).toEqual([[text, 3], [text, 4]])
        expect(lineBreakBounds(second, "before")).toEqual([[text, 3], [text, 4]])
    })

    test("treats Notion's sentinel as an invisible trailing line", () => {
        const e = editor("<p>one\n\u200b</p>")
        const text = e.querySelector("p").firstChild
        const lines = editorLines(e)
        expect(lines.map(line => [line.text, line.blank]))
            .toEqual([["one", false], ["", true]])
        expect(lineBreakBounds(lines[1], "before"))
            .toEqual([[text, 3], [text, 4]])
        expect(lineContentStart(lines[1])).toEqual([text, 4])
    })
})

describe("lineCaretAt", () => {
    test("reads the caret's line and offset in a multi-line block", () => {
        const e = editor("<p>ab<br><br></p>")
        caretAt(e.querySelector("p"), 2)
        const at = lineCaretAt(e)
        expect(at?.lines.map(line => line.text)).toEqual(["ab", ""])
        expect(at?.index).toBe(1)
        expect(at?.offset).toBe(3)
    })

    test("skips Notion's zero-width sentinel in the text model", () => {
        const e = editor("<p>one\n\u200b</p>")
        const text = e.querySelector("p").firstChild
        caretAt(text, 4)
        const at = lineCaretAt(e)
        expect(at?.lines.map(line => line.text)).toEqual(["one", ""])
        expect(at?.index).toBe(1)
        expect(at?.offset).toBe(4)
    })

    test("falls back to the editable leaf's direct text", () => {
        // A Notion-like leaf with an inner block descendant: blockCaret
        // rejects a caret in the leaf's direct text, so the leaf itself is
        // the fallback block.
        document.body.innerHTML =
            '<div contenteditable="true" id="leaf"><div>inner</div>one<br><br></div>'
        const leaf = document.getElementById("leaf")
        caretAt(leaf, 3)
        const at = lineCaretAt(leaf)
        expect(at?.lines.map(line => line.text)).toEqual(["innerone", ""])
        expect(at?.index).toBe(1)
        expect(at?.offset).toBe(9)
    })

    test("places a leading blank line's content before its break", () => {
        const e = editor("<p><br>one</p>")
        const [blank] = editorLines(e)
        expect(lineContentStart(blank)).toEqual([e.querySelector("p"), 0])
    })
})

describe("editor target resolution", () => {
    test("prefers Notion's inner editable leaf over its wrapper", () => {
        document.body.innerHTML =
            '<div contenteditable="true" id="wrapper">' +
            '<div contenteditable="true" data-content-editable-leaf="true" id="leaf">text here</div>' +
            '</div>'
        const wrapper = document.getElementById("wrapper")
        const leaf = document.getElementById("leaf")
        caretAt(leaf.firstChild, 4)
        expect(caretEditor(wrapper)).toBe(leaf)
    })
})
