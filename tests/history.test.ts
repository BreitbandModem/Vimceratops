import { redo, undo } from "../src/vim/history"
import { state } from "../src/state"

/** Install a native history command that behaves like the browser's. */
function installHistory(command: "undo" | "redo", fn: () => void): void {
    Object.defineProperty(document, "execCommand", {
        configurable: true,
        writable: true,
        value: jest.fn((name: string) => {
            if (name !== command) return false
            fn()
            return true
        }),
    })
}

function caretAt(node: Node, offset: number, end = offset): Selection {
    const selection = document.getSelection()!
    selection.setBaseAndExtent(node, offset, node, end)
    return selection
}

function editable(text: string): HTMLElement {
    document.body.innerHTML =
        `<div contenteditable="true" tabindex="0" id="editor">${text}</div>`
    const editor = document.getElementById("editor")!
    Object.defineProperty(editor, "isContentEditable", { value: true })
    editor.focus()
    if (editor.firstChild) caretAt(editor.firstChild, 0)
    return editor
}

beforeEach(() => {
    jest.useFakeTimers()
    state.mode = "normal"
})

afterEach(() => {
    // Let the guard and any page timer fire their cleanup.
    jest.advanceTimersByTime(2000)
    jest.useRealTimers()
    state.mode = "insert"
    document.getSelection()?.removeAllRanges()
    document.body.innerHTML = ""
})

test("a textarea undo leaves the caret at the restored range start", async () => {
    document.body.innerHTML = '<textarea id="editor"></textarea>'
    const editor = document.getElementById("editor") as HTMLTextAreaElement
    editor.value = "hello world"
    editor.focus()
    editor.setSelectionRange(6, 6)
    installHistory("undo", async () => {
        editor.value = "hello world"
        editor.setSelectionRange(6, 11)
    })

    expect(await undo(editor)).toBe(true)
    expect([editor.selectionStart, editor.selectionEnd]).toEqual([6, 6])
})

test("a textarea redo collapses the restored range too", async () => {
    document.body.innerHTML = '<textarea id="editor"></textarea>'
    const editor = document.getElementById("editor") as HTMLTextAreaElement
    editor.value = "hello "
    editor.focus()
    editor.setSelectionRange(6, 6)
    installHistory("redo", async () => {
        editor.value = "hello world"
        editor.setSelectionRange(6, 11)
    })

    expect(await redo(editor)).toBe(true)
    expect([editor.selectionStart, editor.selectionEnd]).toEqual([6, 6])
})

test("a model-owned contenteditable gets undo before execCommand", async () => {
    const editor = editable("hello world")
    editor.addEventListener("keydown", event => {
        if (event.ctrlKey && !event.shiftKey && event.key === "z") {
            event.preventDefault()
            editor.textContent = "hello"
        }
    })
    const execCommand = jest.fn(() => true)
    Object.defineProperty(document, "execCommand", {
        configurable: true,
        writable: true,
        value: execCommand,
    })

    expect(await undo(editor)).toBe(true)
    expect(editor.textContent).toBe("hello")
    expect(execCommand).not.toHaveBeenCalled()
})

test("redo offers the model-owned editor its shift chord", async () => {
    const editor = editable("hello")
    editor.addEventListener("keydown", event => {
        if (event.ctrlKey && event.shiftKey && event.key.toLowerCase() === "z") {
            event.preventDefault()
            editor.textContent = "hello world"
        }
    })
    const execCommand = jest.fn(() => true)
    Object.defineProperty(document, "execCommand", {
        configurable: true,
        writable: true,
        value: execCommand,
    })

    expect(await redo(editor)).toBe(true)
    expect(editor.textContent).toBe("hello world")
    expect(execCommand).not.toHaveBeenCalled()
})

test("a plain contenteditable still falls back to the native command", async () => {
    const editor = editable("hello")
    installHistory("undo", async () => {
        editor.textContent = "world"
    })

    expect(await undo(editor)).toBe(true)
    expect(editor.textContent).toBe("world")
})

test("an async native undo that reports false still collapses", async () => {
    const editor = editable("hello world")
    const text = editor.firstChild as Text
    const selection = caretAt(text, 6)
    Object.defineProperty(document, "execCommand", {
        configurable: true,
        writable: true,
        value: jest.fn((command: string) => {
            if (command === "undo") {
                // ProseMirror consumes the command and restores the range
                // on a later task, while execCommand reports nothing.
                setTimeout(() => caretAt(text, 6, 11), 10)
            }
            return false
        }),
    })

    expect(await undo(editor)).toBe(false)
    jest.advanceTimersByTime(10)
    document.dispatchEvent(new Event("selectionchange"))
    expect(selection.isCollapsed).toBe(true)
    expect(selection.anchorOffset).toBe(6)
})

test("a site-owned undo collapses its async restored range", async () => {
    document.body.innerHTML = `
        <div data-block-id="a">
            <div id="editor" contenteditable="true"
                 data-content-editable-leaf="true" tabindex="0">one two</div>
        </div>`
    const editor = document.getElementById("editor")!
    Object.defineProperty(editor, "isContentEditable", { value: true })
    editor.focus()
    const text = editor.firstChild as Text
    const selection = caretAt(text, 4)
    editor.addEventListener("keydown", event => {
        if (event.ctrlKey && event.key === "z") {
            event.preventDefault()
            // Notion applies its history asynchronously and restores the
            // selection that preceded the edit.
            setTimeout(() => caretAt(text, 0, 7), 10)
        }
    })

    expect(await undo(editor)).toBe(true)
    jest.advanceTimersByTime(10)
    document.dispatchEvent(new Event("selectionchange"))
    expect(selection.isCollapsed).toBe(true)
    expect(selection.anchorOffset).toBe(0)
})

test("a Docs-style menu undo collapses its async restored range", async () => {
    const frame = document.createElement("iframe")
    frame.className = "docs-texteventtarget-iframe"
    document.body.append(frame)
    const doc = frame.contentDocument!
    doc.body.innerHTML =
        '<div contenteditable="true" id="mirror">world</div>'
    const mirror = doc.getElementById("mirror")!
    Object.defineProperty(mirror, "isContentEditable", { value: true })
    const text = mirror.firstChild as Text
    const selection = doc.getSelection()!
    selection.setBaseAndExtent(text, 0, text, 0)

    // Docs owns history behind its Edit menu and applies the undo on a
    // later task, restoring the pre-edit range in the accessibility mirror.
    const item = document.createElement("div")
    item.className = "goog-menuitem"
    item.innerHTML =
        '<div class="docs-icon-img docs-icon-editors-ia-undo"></div>'
    item.addEventListener("click", async () => {
        setTimeout(() => {
            mirror.textContent = "hello world"
            const restored = mirror.firstChild as Text
            selection.setBaseAndExtent(restored, 0, restored, 5)
        }, 10)
    })
    document.body.append(item)

    expect(await undo(mirror)).toBe(true)
    jest.advanceTimersByTime(10)
    doc.dispatchEvent(new Event("selectionchange"))
    expect(selection.isCollapsed).toBe(true)
    expect(selection.anchorOffset).toBe(0)
})

test("undo does not collapse a visual selection", async () => {
    const editor = editable("hello world")
    const text = editor.firstChild as Text
    const selection = caretAt(text, 6)
    installHistory("undo", () => caretAt(text, 6, 11))
    state.mode = "visual"

    expect(await undo(editor)).toBe(true)
    expect(selection.isCollapsed).toBe(false)
    expect(selection.toString()).toBe("world")
})

test("the guard stops listening when its window expires", async () => {
    const editor = editable("hello world")
    const text = editor.firstChild as Text
    const selection = caretAt(text, 6)
    Object.defineProperty(document, "execCommand", {
        configurable: true,
        writable: true,
        value: jest.fn((command: string) => {
            // Restore only after the guard's window has closed.
            if (command === "undo") setTimeout(() => caretAt(text, 6, 11), 1500)
            return false
        }),
    })

    await undo(editor)
    jest.advanceTimersByTime(1500)
    document.dispatchEvent(new Event("selectionchange"))

    // Past the window the page's selection is no longer ours to rewrite.
    expect(selection.isCollapsed).toBe(false)
})
