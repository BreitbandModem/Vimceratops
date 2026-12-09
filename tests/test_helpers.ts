/// <reference types="jest" />
/** Shared jsdom helpers for the editor unit tests: real selections on
 * inputs, and a small `execCommand` that performs the edits a browser
 * would. jsdom has no editing commands, and the Vim layer deliberately
 * delegates every text change to the page. */

/** Install a minimal `execCommand` on a document. Input and textarea edits
 * use their own selection, as a focused field does in Firefox; other
 * commands delete or insert into the document selection, which is enough
 * for the contenteditable branches. */
export function installExecCommand(doc: Document = document): jest.Mock {
    const mock = jest.fn((command: string, _showUI?: boolean, value = "") => {
        const active = doc.activeElement
        if (
            active instanceof doc.defaultView.HTMLInputElement ||
            active instanceof doc.defaultView.HTMLTextAreaElement
        ) {
            const start = active.selectionStart ?? 0
            const end = active.selectionEnd ?? start
            if (command === "insertText" || command === "insertParagraph") {
                const insert = command === "insertParagraph" ? "\n" : value
                active.value =
                    active.value.slice(0, start) +
                    insert +
                    active.value.slice(end)
                const caret = start + insert.length
                active.setSelectionRange(caret, caret)
                return true
            }
            if (command === "delete") {
                active.value =
                    active.value.slice(0, start) + active.value.slice(end)
                active.setSelectionRange(start, start)
                return true
            }
            return false
        }
        const selection = doc.getSelection()
        if (!selection?.rangeCount) return false
        const range = selection.getRangeAt(0)
        if (command === "insertText") {
            range.deleteContents()
            if (value) {
                const node = doc.createTextNode(value)
                range.insertNode(node)
                selection.setBaseAndExtent(node, node.length, node, node.length)
            } else {
                selection.collapseToStart()
            }
            return true
        }
        if (command === "delete") {
            range.deleteContents()
            selection.collapseToStart()
            return true
        }
        if (command === "insertParagraph") {
            range.deleteContents()
            let node = range.startContainer
            let offset = range.startOffset
            if (node.nodeType !== Node.TEXT_NODE) {
                const child = node.childNodes[offset]
                const previous = node.childNodes[offset - 1]
                if (child?.nodeType === Node.TEXT_NODE) {
                    node = child
                    offset = 0
                } else if (previous?.nodeType === Node.TEXT_NODE) {
                    node = previous
                    offset = previous.textContent.length
                } else return false
            }
            const text = node as Text
            const after = text.data.slice(offset)
            text.data = text.data.slice(0, offset)
            const block =
                text.parentElement?.closest(
                    "p,div,li,h1,h2,h3,h4,h5,h6,pre,blockquote",
                ) ?? text.parentElement
            const opened = doc.createElement(
                block.nodeName === "LI" ? "li" : "p",
            )
            opened.textContent = after
            block.after(opened)
            selection.setBaseAndExtent(opened, 0, opened, 0)
            return true
        }
        if (command === "insertLineBreak") {
            range.deleteContents()
            const br = doc.createElement("br")
            range.insertNode(br)
            // Browsers add a filler break so a line opened at the end of a
            // block stays visible.
            if (!br.nextSibling) br.after(doc.createElement("br"))
            const parent = br.parentNode as Node
            const index = Array.prototype.indexOf.call(parent.childNodes, br)
            selection.setBaseAndExtent(parent, index + 1, parent, index + 1)
            return true
        }
        return false
    })
    Object.defineProperty(doc, "execCommand", {
        value: mock,
        configurable: true,
        writable: true,
    })
    return mock
}

export function removeExecCommand(doc: Document = document): void {
    delete (doc as any).execCommand
}

/** A focused textarea with a selection. */
export function textarea(
    value: string,
    start = 0,
    end = start,
    direction: "forward" | "backward" | "none" = start === end
        ? "none"
        : "forward",
): HTMLTextAreaElement {
    document.body.innerHTML = '<textarea id="editor"></textarea>'
    const editor = document.getElementById("editor") as HTMLTextAreaElement
    editor.value = value
    editor.focus()
    editor.setSelectionRange(
        Math.min(start, end),
        Math.max(start, end),
        direction,
    )
    return editor
}

/** A contenteditable editor built from markup. */
export function rich(markup: string): HTMLElement {
    document.body.innerHTML = `<div contenteditable="true" id="editor">${markup}</div>`
    return document.getElementById("editor")
}

/** Place a collapsed caret in a DOM point. */
export function caretAt(node: Node, offset: number): void {
    const range = document.createRange()
    range.setStart(node, offset)
    range.collapse(true)
    const selection = document.getSelection()
    selection.removeAllRanges()
    selection.addRange(range)
}

/** jsdom implements Selection's range API but not `modify`. The editor
 * uses it to extend the caret one character, so provide that much for
 * single-text-node editors; real-browser motion is covered by the e2e
 * suites. */
export function installSelectionModify(): void {
    const proto = window.Selection.prototype as any
    if (proto.modify) return
    proto.modify = function (
        alter: "extend" | "move",
        direction: "forward" | "backward",
        granularity: string,
    ) {
        if (granularity !== "character") return
        const node = this.focusNode
        if (!node || node.nodeType !== Node.TEXT_NODE) return
        const delta = direction === "forward" ? 1 : -1
        const offset = Math.max(
            0,
            Math.min(node.length, this.focusOffset + delta),
        )
        if (alter === "extend")
            this.setBaseAndExtent(
                this.anchorNode,
                this.anchorOffset,
                node,
                offset,
            )
        else this.collapse(node, offset)
    }
}

export function removeSelectionModify(): void {
    delete (window.Selection.prototype as any).modify
}

/** jsdom does not compute `isContentEditable`. The editor branches on it,
 * so expose the obvious value for elements with the attribute. */
export function installContentEditable(): void {
    if ("isContentEditable" in HTMLElement.prototype) return
    Object.defineProperty(HTMLElement.prototype, "isContentEditable", {
        configurable: true,
        get() {
            return this.getAttribute("contenteditable") === "true"
        },
    })
}

export function removeContentEditable(): void {
    delete (HTMLElement.prototype as any).isContentEditable
}
