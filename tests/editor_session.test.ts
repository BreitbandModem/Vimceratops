/// <reference types="jest" />
/**
 * The command-scoped editor session. These tests pin the resolution
 * contract (surface, policy, key-only), the fresh-snapshot rule, and the
 * nested begin/end stack that lets counted repeats share one dispatch.
 */
import {
    beginEditorSession,
    endEditorSession,
    sessionFor,
} from "../src/vim/editor_session"
import { DomSurface } from "../src/vim/surface/drivers/dom"
import { FlatSurface } from "../src/vim/surface/drivers/flat"
import {
    caretAt,
    installContentEditable,
    installExecCommand,
    rich,
    textarea,
} from "./test_helpers"

describe("editor session", () => {
    afterEach(() => {
        document.body.innerHTML = ""
    })

    test("resolves a flat surface and delegates reads, writes and selection", () => {
        installExecCommand(document)
        const editor = textarea("alpha beta", 6)
        const session = sessionFor(editor)

        expect(session.surface).toBeInstanceOf(FlatSurface)
        expect(session.surface?.id).toBe("flat-surface")
        expect(session.policy).toBeNull()
        expect(session.keyOnly).toBe(false)
        expect(session.snapshot()?.text()).toBe("alpha beta")

        expect(session.setSelection(1, 4)).toBe(true)
        expect(editor.selectionStart).toBe(1)
        expect(editor.selectionEnd).toBe(4)

        const result = session.apply({
            from: 0,
            to: 5,
            text: "X",
            select: { anchor: 1 },
        })
        expect(result.applied).toBe(true)
        expect(editor.value).toBe("X beta")
        expect(session.snapshot()?.text()).toBe("X beta")

        session.focus()
        expect(document.activeElement).toBe(editor)
    })

    test("resolves the DOM surface from the caret's block", () => {
        installContentEditable()
        const editor = rich("<p>alpha beta</p>")
        const text = editor.querySelector("p")?.firstChild as Text
        caretAt(text, 2)

        const session = sessionFor(editor)

        expect(session.surface).toBeInstanceOf(DomSurface)
        expect(session.surface?.id).toBe("dom-surface")
        const snapshot = session.snapshot()
        expect(snapshot?.caretBlock.text).toBe("alpha beta")
        expect(snapshot?.caretBlock.caret).toBe(2)
        expect(session.keyOnly).toBe(false)
    })

    test("identifies the Docs accessibility mirror as key-only", () => {
        const frame = document.createElement("iframe")
        frame.className = "docs-texteventtarget-iframe"
        document.body.append(frame)
        const doc = frame.contentDocument as Document
        doc.body.innerHTML =
            '<div contenteditable="true" id="mirror">alpha</div>'
        const mirror = doc.getElementById("mirror") as HTMLElement

        const session = sessionFor(mirror)

        expect(session.keyOnly).toBe(true)
        expect(session.policy?.id).toBe("docs")
    })

    test("nativeKey only dispatches through key-only targets", () => {
        const editor = textarea("alpha", 0)
        expect(sessionFor(editor).nativeKey("forward_char")).toBe(false)

        const frame = document.createElement("iframe")
        frame.className = "docs-texteventtarget-iframe"
        document.body.append(frame)
        const doc = frame.contentDocument as Document
        doc.body.innerHTML =
            '<div contenteditable="true" id="mirror">alpha</div>'
        const mirror = doc.getElementById("mirror") as HTMLElement
        expect(sessionFor(mirror).nativeKey("forward_char")).toBe(true)
    })

    test("nests begin/end sessions per element and closes them safely", () => {
        const editor = textarea("x", 0)
        const outer = beginEditorSession(editor)
        expect(sessionFor(editor)).toBe(outer)

        const inner = beginEditorSession(editor)
        expect(sessionFor(editor)).toBe(inner)

        endEditorSession(editor, inner)
        expect(sessionFor(editor)).toBe(outer)

        endEditorSession(editor, outer)
        expect(sessionFor(editor)).not.toBe(outer)

        // A double close is a no-op, not an exception.
        endEditorSession(editor, outer)
    })

    test("reports no surface when the element cannot be served", () => {
        const div = document.createElement("div")
        div.textContent = "not an editor"
        document.body.append(div)

        const session = sessionFor(div)

        expect(session.surface).toBeNull()
        expect(session.snapshot()).toBeNull()
        expect(session.setSelection(0)).toBe(false)
        expect(session.apply({ from: 0, to: 0, text: "" }).applied).toBe(false)
    })
})
