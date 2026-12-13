/// <reference types="jest" />
/** Adapter resolution: Docs' contenteditable mirror, plain fields and the
 * fail-closed key-only text-input case. */
import { adapterFor, forgetAdapter } from "../src/editor/resolve"
import { FlatAdapter } from "../src/editor/flat"
import { RichAdapter } from "../src/editor/rich"
import {
    caretAt,
    installContentEditable,
    installExecCommand,
    removeContentEditable,
    removeExecCommand,
    textarea,
} from "./test_helpers"

beforeEach(() => {
    installContentEditable()
    installExecCommand()
})
afterEach(() => {
    removeContentEditable()
    removeExecCommand()
    document.body.innerHTML = ""
})

test("a plain textarea resolves to the flat adapter", () => {
    const editor = textarea("alpha", 0)
    expect(adapterFor(editor)).toBeInstanceOf(FlatAdapter)
})

test("a readable contenteditable resolves to the rich adapter", () => {
    document.body.innerHTML = '<div contenteditable="true" id="editor"><p>one</p></div>'
    const editor = document.getElementById("editor")!
    caretAt(editor.querySelector("p").firstChild, 0)

    expect(adapterFor(editor)).toBeInstanceOf(RichAdapter)
})

test("Docs' contenteditable event target resolves to the rich adapter", () => {
    const frame = document.createElement("iframe")
    frame.className = "docs-texteventtarget-iframe"
    document.body.append(frame)
    const doc = frame.contentDocument!
    doc.body.innerHTML =
        '<div contenteditable="true" id="mirror"><p>alpha</p></div>'
    const mirror = doc.getElementById("mirror")!
    Object.defineProperty(mirror, "isContentEditable", { value: true })
    const range = doc.createRange()
    range.setStart(mirror.querySelector("p").firstChild, 0)
    range.collapse(true)
    const selection = doc.getSelection()!
    selection.removeAllRanges()
    selection.addRange(range)

    expect(adapterFor(mirror)).toBeInstanceOf(RichAdapter)
})

test("a key-only text input declines instead of flat-editing the window", () => {
    const frame = document.createElement("iframe")
    frame.className = "docs-texteventtarget-iframe"
    document.body.append(frame)
    const doc = frame.contentDocument!
    doc.body.innerHTML = '<textarea id="mirror">alpha</textarea>'
    const mirror = doc.getElementById("mirror") as HTMLTextAreaElement
    mirror.value = "alpha"
    mirror.setSelectionRange(0, 0)
    forgetAdapter(mirror)

    expect(adapterFor(mirror)).toBeNull()
})
