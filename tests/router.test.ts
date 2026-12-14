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

import { dispatchExstr, setHostBindingHandler, setRouterEffects } from "../src/router"
import { settings } from "../src/settings"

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
    setRouterEffects(null)
    document.body.innerHTML = ""
})

test("debug logging names the adapter and declined commands", async () => {
    const previous = settings.debug
    settings.debug = true
    const info = jest.spyOn(console, "info").mockImplementation(() => undefined)
    const warning = jest.spyOn(console, "warn").mockImplementation(() => undefined)
    try {
        const editor = textarea("alpha", 0)
        state.editor = editor

        await runCommand("forward_char")
        expect(info).toHaveBeenCalledWith(
            "[vimceratops]",
            "vim.forward_char",
            "adapter=flat",
        )

        await runCommand("indent")
        expect(warning).toHaveBeenCalledWith(
            "[vimceratops]",
            "vim.indent declined",
            "adapter=flat",
            "<textarea#editor>",
        )
    } finally {
        settings.debug = previous
        info.mockRestore()
        warning.mockRestore()
    }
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

test("an Ace mirror textarea with no model surface declines instead of moving", async () => {
    // `.ace_editor` textareas are structurally refused by the flat driver:
    // the engine must not treat the windowed mirror as the document. A real
    // Ace resolves through the model surface; with no page realm, no-op.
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

    await runCommand("forward_char")
    await runCommand("forward_word")
    expect(keys).toEqual([])
    expect(editor.selectionStart).toBe(0)
    expect(editor.value).toBe("alpha beta")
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

test("clipboard, badge and test-hook writes go through the effect adapter", async () => {
    const editor = textarea("alpha", 0, 3)
    state.editor = editor
    state.mode = "visual"
    const render = jest.fn()
    const recordClip = jest.fn()
    const copy = jest.fn()
    setRouterEffects({ render, recordClip, copy })

    await runCommand("visual_yank")

    expect(state.register).toMatchObject({ text: "alp", linewise: false })
    expect(recordClip).toHaveBeenCalledWith("alp")
    expect(copy).toHaveBeenCalledWith("alp")
    expect(render).toHaveBeenCalled()
    // The default browser clipboard path is not used once an adapter is set.
    expect(writeText).not.toHaveBeenCalled()
})
