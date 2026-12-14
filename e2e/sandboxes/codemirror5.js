// A CodeMirror 5 editor. CM5 renders its document in a `.CodeMirror` wrapper
// and mirrors focus/selection into a hidden textarea (or contenteditable).
// That hidden field is not the document: CM5 exposes the real instance on
// `wrapper.CodeMirror`, which is the model the adapter must drive.
import CodeMirror from "codemirror5"
import css from "codemirror5/lib/codemirror.css"

const style = document.createElement("style")
style.textContent =
    css +
    "\n.CodeMirror { width: 640px; height: 220px; font-size: 14px; border: 1px solid #ccc; }"
document.head.append(style)

const initial = "hello code world\nsecond line"
const host = document.getElementById("editor")
const editor = CodeMirror(host, {
    value: initial,
    mode: "text/plain",
    inputStyle: "textarea",
    lineWrapping: true,
})
editor.setSize("640px", "220px")
editor.getWrapperElement().id = "cm5-editor"

const text = () => editor.getValue()

window.cm5 = editor
window.docJSON = () => JSON.stringify(text().split("\n"))
window.docText = text
window.selectionJSON = () => {
    const anchor = editor.indexFromPos(editor.getCursor("anchor"))
    const head = editor.indexFromPos(editor.getCursor("head"))
    return JSON.stringify({ anchor, head })
}
window.caret = () => editor.indexFromPos(editor.getCursor("head"))
window.range = () => {
    const anchor = editor.indexFromPos(editor.getCursor("anchor"))
    const head = editor.indexFromPos(editor.getCursor("head"))
    return {
        anchor,
        focus: head,
        text: editor.getSelection(),
    }
}
window.kind = "code"
window.reset = (value = null) => {
    editor.setValue(value === null ? initial : value)
    editor.clearHistory()
    editor.setCursor({ line: 0, ch: 0 })
    editor.focus()
    return true
}
window.placeAt = (needle, offset = 0) => {
    const index = text().indexOf(needle)
    if (index < 0) return false
    editor.setCursor(editor.posFromIndex(index + offset))
    editor.focus()
    return true
}
window.selectRange = needle => {
    const value = text()
    const index = value.indexOf(needle)
    if (index < 0) return false
    editor.setSelection(
        editor.posFromIndex(index),
        editor.posFromIndex(index + needle.length),
    )
    editor.focus()
    return true
}
window.ready = true
