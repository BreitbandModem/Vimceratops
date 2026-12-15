/// <reference types="jest" />
/**
 * Command-layer outcomes: the registry wrappers over the engine.
 *
 * These tests drive the real dispatch (`runCommand`) so they cover the
 * context construction, the in-band register/clipboard/mode application and
 * the count ownership that replaced `CommandMeta`. Engine behaviour itself is
 * covered by the module suites; this file pins the contract between them.
 */
(globalThis as any).__VIM_EXTENSION_TEST__ = false

import { runCommand, setRouterEffects } from "../src/router"
import { state } from "../src/state"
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
    state.register = null
    state.editor = null
    state.mode = "insert"
    state.suffix = ""
    state.count = ""
    state.pendingKeys = []
    state.operator = null
    state.charCapture = null
    state.lastFind = null
    state.search = null
})

afterEach(() => {
    removeExecCommand()
    removeContentEditable()
    removeSelectionModify()
    setRouterEffects(null)
    document.body.innerHTML = ""
})

describe("command outcomes", () => {
    test("x returns its register and the normal-mode handoff", async () => {
        const editor = textarea("alpha", 0)
        state.editor = editor

        expect(await runCommand("delete_under_caret")).toEqual({
            register: { text: "a", linewise: false },
            mode: "normal",
        })
        expect(editor.value).toBe("lpha")
        expect(state.register).toEqual({ text: "a", linewise: false })
    })

    test("a count belongs to the command, not the dispatcher", async () => {
        const editor = textarea("abcdef", 0)
        state.editor = editor

        expect(await runCommand("forward_char", [], 3)).toEqual({ ok: true })
        expect(editor.selectionStart).toBe(3)
    })

    test("a declined command reports it and names its mode", async () => {
        const editor = textarea("abc", 3)
        state.editor = editor

        expect(await runCommand("delete_under_caret")).toEqual({
            ok: false,
            mode: "normal",
        })
        expect(editor.value).toBe("abc")
    })

    test("dd returns one linewise register and enters normal mode", async () => {
        const editor = textarea("one\ntwo\nthree", 5)
        state.editor = editor
        state.mode = "normal"

        expect(await runCommand("operator_start", ["d"])).toEqual({
            mode: "operator",
        })
        expect(await runCommand("operator_apply", ["line"])).toEqual({
            register: { text: "two\n", linewise: true },
            mode: "normal",
        })
        expect(state.register).toEqual({ text: "two\n", linewise: true })
        expect(editor.value).toBe("one\nthree")
    })

    test("y returns a register, copies it, and stays normal", async () => {
        const editor = textarea("alpha", 0, 3)
        state.editor = editor
        state.mode = "visual"
        const copy = jest.fn()
        setRouterEffects({ render: jest.fn(), recordClip: jest.fn(), copy })

        expect(await runCommand("visual_yank")).toEqual({
            register: { text: "alp", linewise: false },
            clipboard: true,
            mode: "normal",
        })
        expect(state.register).toEqual({ text: "alp", linewise: false })
        expect(copy).toHaveBeenCalledWith("alp")
    })

    test("ci` deletes inside backticks/code while ca` removes the delimiters", async () => {
        const field = textarea("say `some code` end", 5)
        state.editor = field
        state.mode = "normal"

        expect(await runCommand("operator_start", ["c"])).toEqual({
            mode: "operator",
        })
        expect(await runCommand("operator_apply", ["inside_backticks"]))
            .toEqual({
                register: { text: "some code", linewise: false },
                mode: "insert",
            })
        expect(field.value).toBe("say `` end")
        expect(field.selectionStart).toBe(5)
        field.setRangeText("NEW", field.selectionStart, field.selectionEnd, "end")
        expect(field.value).toBe("say `NEW` end")

        const cleared = textarea("say `some code` end", 5)
        state.editor = cleared
        state.mode = "normal"
        await runCommand("operator_start", ["c"])
        expect((await runCommand("operator_apply", ["around_backticks"]))?.mode)
            .toBe("insert")
        expect(cleared.value).toBe("say  end")
    })

    test("ci` clears a rich code element's contents while ca` removes the element", async () => {
        document.body.innerHTML =
            '<div contenteditable="true" id="editor">say ' +
            '<code id="c">some code</code> end</div>'
        const editor = document.getElementById("editor")!
        const code = document.getElementById("c")!
        caretAt(code.firstChild!, 2)
        state.editor = editor
        state.mode = "normal"

        await runCommand("operator_start", ["c"])
        expect(await runCommand("operator_apply", ["inside_backticks"]))
            .toEqual({
                register: { text: "some code", linewise: false },
                mode: "insert",
            })
        expect(editor.textContent).toBe("say  end")

        document.body.innerHTML =
            '<div contenteditable="true" id="editor">say ' +
            '<code id="c">some code</code> end</div>'
        const clearedEditor = document.getElementById("editor")!
        const clearedCode = document.getElementById("c")!
        caretAt(clearedCode.firstChild!, 2)
        state.editor = clearedEditor
        state.mode = "normal"
        await runCommand("operator_start", ["c"])
        expect((await runCommand("operator_apply", ["around_backticks"]))?.mode)
            .toBe("insert")
        expect(clearedEditor.querySelector("code")).toBeNull()
        expect(clearedEditor.textContent).toBe("say  end")
    })

    test("cgn changes the current search match and enters insert mode", async () => {
        const editor = textarea("alpha beta gamma beta", 0)
        state.editor = editor
        state.mode = "normal"

        expect(await runCommand("search", ["beta"])).toEqual({ ok: true })
        expect([editor.selectionStart, editor.selectionEnd]).toEqual([6, 10])
        expect(await runCommand("operator_start", ["c"])).toEqual({
            mode: "operator",
        })
        expect(await runCommand("operator_apply", ["search_match_forward"]))
            .toEqual({
                register: { text: "beta", linewise: false },
                mode: "insert",
            })
        expect(editor.value).toBe("alpha  gamma beta")
        expect(editor.selectionStart).toBe(6)
    })

    test("dgn deletes the next match when the caret is off a match", async () => {
        const editor = textarea("alpha beta gamma beta", 0)
        state.editor = editor
        state.mode = "normal"

        await runCommand("search", ["beta"])
        editor.setSelectionRange(4, 4)
        await runCommand("operator_start", ["d"])
        expect(await runCommand("operator_apply", ["search_match_forward"]))
            .toEqual({
                register: { text: "beta", linewise: false },
                mode: "normal",
            })
        expect(editor.value).toBe("alpha  gamma beta")
    })

    test("gn selects the current match in visual mode and extends to the next", async () => {
        const editor = textarea("foo bar foo baz foo", 0)
        state.editor = editor
        state.mode = "normal"

        await runCommand("search", ["foo"])
        expect([editor.selectionStart, editor.selectionEnd]).toEqual([8, 11])
        expect(await runCommand("search_match_forward")).toEqual({
            mode: "visual",
        })
        expect(state.mode).toBe("visual")
        expect(await runCommand("search_match_forward")).toEqual({ ok: true })
        expect([editor.selectionStart, editor.selectionEnd]).toEqual([8, 19])

        editor.setSelectionRange(8, 11)
        await runCommand("search_match_backward")
        expect([editor.selectionStart, editor.selectionEnd]).toEqual([0, 11])
    })

    test("gn declines without a remembered search", async () => {
        const editor = textarea("foo bar foo", 0)
        state.editor = editor
        state.mode = "normal"
        expect(await runCommand("search_match_forward")).toEqual({ ok: false })
        expect(editor.selectionStart).toBe(0)
    })

    test("a put takes the register from the state, not from arguments", async () => {
        const editor = textarea("abc", 1)
        state.editor = editor
        state.register = { text: "X", linewise: false }

        expect(await runCommand("put_after")).toEqual({ ok: true })
        expect(editor.value).toBe("aXbc")
    })

    test("a put without a register declines", async () => {
        const editor = textarea("abc", 1)
        state.editor = editor

        expect(await runCommand("put_after")).toEqual({ ok: false })
        expect(editor.value).toBe("abc")
    })

    test("o opens a line and hands over to insert mode", async () => {
        const editor = textarea("one\ntwo", 1)
        state.editor = editor

        expect(await runCommand("open_below")).toEqual({ mode: "insert" })
        expect(state.mode).toBe("insert")
        expect(editor.value).toBe("one\n\ntwo")
    })

    test("f arms the capture and the captured key moves and returns", async () => {
        const editor = textarea("alpha beta", 0)
        state.editor = editor

        expect(await runCommand("find")).toEqual({ mode: "char" })
        expect(state.charCapture).toBe("f")
        expect(await runCommand("char_apply", [
            String("b".codePointAt(0)),
        ])).toEqual({ ok: true, mode: "normal" })
        expect(editor.selectionStart).toBe(6)
        expect(state.lastFind).toEqual({ char: "b", kind: "f" })
    })

    test("a visual change returns its register and enters insert mode", async () => {
        const editor = textarea("alpha", 0, 3)
        state.editor = editor
        state.mode = "visual"

        expect(await runCommand("visual_change")).toEqual({
            register: { text: "alp", linewise: false },
            mode: "insert",
        })
        expect(editor.value).toBe("ha")
        expect(state.mode).toBe("insert")
    })

    test("visual line start names the mode that the maps still call visualline", async () => {
        const editor = rich("<p>one</p><p>two</p>")
        caretAt(editor.querySelector("p").firstChild, 0)
        state.editor = editor
        state.mode = "normal"

        expect(await runCommand("visual_line_start")).toEqual({
            mode: "visualline",
        })
        expect(state.mode).toBe("visualline")
    })
})
