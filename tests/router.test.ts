/** The command proxy stores delete/change text in the unnamed register and
 * keeps the system clipboard for explicit yanks only. */
(globalThis as any).__VIM_EXTENSION_TEST__ = false

import {
    installContentEditable,
    installExecCommand,
    installSelectionModify,
    removeContentEditable,
    removeExecCommand,
    removeSelectionModify,
    textarea,
} from "./test_helpers"

import { dispatchExstr, setHostBindingHandler } from "../src/router"

const { state } = require("../src/state")
const { runCommand } = require("../src/router")

const writeText = jest.fn()

beforeEach(() => {
    installExecCommand()
    installContentEditable()
    installSelectionModify()
    writeText.mockReset()
    Object.defineProperty(navigator, "clipboard", {
        configurable: true,
        value: { writeText },
    })
    state.register = null
    state.editor = null
})

afterEach(() => {
    removeExecCommand()
    removeContentEditable()
    removeSelectionModify()
    state.register = null
    state.editor = null
    setHostBindingHandler(null)
    document.body.innerHTML = ""
})

test("tridactyl.runbinding forwards its context and key to the host handler", async () => {
    const handler = jest.fn(async () => undefined)
    setHostBindingHandler(handler)

    await dispatchExstr("tridactyl.runbinding visual f")

    expect(handler).toHaveBeenCalledWith("visual", "f")
})

test("tridactyl.runbinding rejects a missing key", async () => {
    const handler = jest.fn(async () => undefined)
    setHostBindingHandler(handler)

    await dispatchExstr("tridactyl.runbinding visual")

    expect(handler).not.toHaveBeenCalled()
})

test("dd stores the deleted line and p pastes it back", async () => {
    const editor = textarea("one\ntwo\nthree", 5)
    state.editor = editor

    await runCommand("operator_start", ["d"])
    await runCommand("operator_apply", ["line"])

    expect(state.register).toMatchObject({ text: "two\n", linewise: true })
    expect(writeText).not.toHaveBeenCalled()

    await runCommand("put_after")
    expect(editor.value).toBe("one\nthree\ntwo")
})

test("mirror textareas move their own caret with native keys", async () => {
    document.body.innerHTML =
        '<div class="ace_editor"><textarea id="ace"></textarea></div>'
    const editor = document.getElementById("ace") as HTMLTextAreaElement
    editor.value = "alpha beta"
    editor.focus()
    editor.setSelectionRange(0, 0)
    state.editor = editor
    const keys: string[] = []
    editor.addEventListener("keydown", event => {
        keys.push(event.key)
        event.preventDefault()
    })

    // The mirrored value belongs to the page, not the textarea: the engine
    // must send arrows for its own caret instead of setting a selection.
    await runCommand("forward_char")
    await runCommand("forward_word")
    await runCommand("next_line")
    expect(keys).toEqual([
        "ArrowRight",
        ...Array(6).fill("ArrowRight"),
        "ArrowDown",
    ])
    expect(editor.selectionStart).toBe(0)
})

test("x stores one character without touching the clipboard", async () => {
    const editor = textarea("alpha", 0)
    state.editor = editor

    await runCommand("delete_under_caret")

    expect(state.register).toMatchObject({ text: "a", linewise: false })
    expect(writeText).not.toHaveBeenCalled()
    expect(editor.value).toBe("lpha")
})

test("an explicit yank still copies to the clipboard", async () => {
    const editor = textarea("alpha", 0, 3)
    state.editor = editor

    await runCommand("visual_yank")

    expect(state.register).toMatchObject({ text: "alp", linewise: false })
    expect(writeText).toHaveBeenCalledWith("alp")
})
