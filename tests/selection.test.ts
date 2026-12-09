/** Direction-aware selection snapshot/restore around a host action. */

import { restoreSelection, snapshotSelection } from "../src/selection"
import {
    caretAt,
    installContentEditable,
    removeContentEditable,
    textarea,
} from "./test_helpers"

beforeAll(installContentEditable)

afterAll(removeContentEditable)

afterEach(() => {
    document.body.innerHTML = ""
})

test("restores a backward textarea selection", () => {
    const editor = textarea("alpha beta", 8, 2, "backward")
    const snapshot = snapshotSelection(editor)
    expect(snapshot).toEqual({
        kind: "text",
        start: 2,
        end: 8,
        direction: "backward",
    })

    editor.setSelectionRange(0, 0)
    expect(restoreSelection(editor, snapshot)).toBe(true)
    expect(editor.selectionStart).toBe(2)
    expect(editor.selectionEnd).toBe(8)
    expect(editor.selectionDirection).toBe("backward")
})

test("restores a forward textarea selection", () => {
    const editor = textarea("alpha beta", 2, 8, "forward")
    const snapshot = snapshotSelection(editor)
    editor.setSelectionRange(0, 0)
    expect(restoreSelection(editor, snapshot)).toBe(true)
    expect(editor.selectionDirection).toBe("forward")
})

test("restores a backward contenteditable selection", () => {
    document.body.innerHTML =
        '<div contenteditable="true" id="editor">alpha beta</div>'
    const editor = document.getElementById("editor") as HTMLElement
    const text = editor.firstChild as Text
    const selection = document.getSelection()
    selection.setBaseAndExtent(text, 9, text, 2)

    const snapshot = snapshotSelection(editor)
    expect(snapshot?.kind).toBe("rich")
    if (snapshot?.kind !== "rich") throw new Error("not a rich snapshot")
    expect(snapshot.anchorNode).toBe(text)
    expect(snapshot.anchorOffset).toBe(9)
    expect(snapshot.focusNode).toBe(text)
    expect(snapshot.focusOffset).toBe(2)

    caretAt(text, 0)
    expect(restoreSelection(editor, snapshot)).toBe(true)
    expect(selection.anchorOffset).toBe(9)
    expect(selection.focusOffset).toBe(2)
})

test("does not restore into a replaced editor", () => {
    const editor = textarea("alpha", 1, 4)
    const snapshot = snapshotSelection(editor)
    editor.remove()
    expect(restoreSelection(editor, snapshot)).toBe(false)
})

test("does not restore detached rich-text nodes", () => {
    document.body.innerHTML =
        '<div contenteditable="true" id="editor"><span>alpha</span></div>'
    const editor = document.getElementById("editor") as HTMLElement
    const span = editor.querySelector("span") as HTMLElement
    const text = span.firstChild as Text
    caretAt(text, 2)
    const snapshot = snapshotSelection(editor)
    text.remove()
    expect(restoreSelection(editor, snapshot)).toBe(false)
})

test("returns null when the selection is outside the editor", () => {
    document.body.innerHTML =
        '<div contenteditable="true" id="editor">alpha</div><p id="other">beta</p>'
    const editor = document.getElementById("editor") as HTMLElement
    const other = document.querySelector("#other") as HTMLElement
    caretAt(other.firstChild as Text, 1)
    expect(snapshotSelection(editor)).toBeNull()
})
