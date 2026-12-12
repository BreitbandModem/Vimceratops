// An Ace editor. Ace renders its document itself and keeps a hidden
// textarea as the input surface, mirroring only the visible lines into it.
// That hidden-textarea model is exactly what the Vim layer meets on real
// Ace-based sites. The engine resolves Ace's own session through the model
// surface for reads and writes, with Ace's undo manager owning history.
import ace from "ace-builds"

const host = document.getElementById("editor")
const mount = document.createElement("div")
mount.id = "ace-editor"
mount.style.cssText =
    "position: relative; width: 640px; height: 220px; font-size: 14px;"
host.append(mount)

ace.config.set("useWorker", false)
const editor = ace.edit("ace-editor")
editor.session.setMode("ace/mode/text")
editor.session.setUseWorker(false)
editor.setOptions({
    showPrintMargin: false,
    highlightActiveLine: true,
    useSoftTabs: true,
})

const initial = "hello code world\nsecond line"
const session = editor.session

const text = () => session.getValue().replace(/\n$/, "")

window.aceEditor = editor
window.docJSON = () => JSON.stringify(text().split("\n"))
window.docText = text
window.selectionJSON = () => JSON.stringify(session.getSelection().toJSON())
window.caret = () =>
    session.getDocument().positionToIndex(session.getSelection().getCursor())
window.range = () => {
    const selection = session.getSelection()
    const range = selection.getRange()
    const doc = session.getDocument()
    const backward = selection.isBackwards()
    return {
        anchor: doc.positionToIndex(backward ? range.end : range.start),
        focus: doc.positionToIndex(backward ? range.start : range.end),
        text: session.getTextRange(range),
    }
}
window.kind = "code"
window.reset = (value = null) => {
    const next = value === null ? initial : value
    session.setValue(next)
    session.getSelection().moveTo(0, 0)
    session.getUndoManager().reset()
    editor.focus()
    return true
}
window.placeAt = (needle, offset = 0) => {
    const index = text().indexOf(needle)
    if (index < 0) return false
    const position = session.getDocument().indexToPosition(index + offset)
    session.getSelection().moveToPosition(position)
    editor.focus()
    return true
}
// Ace owns its selection internally; the mouse test asks the page to model
// the drag rather than setting a DOM selection over the rendered lines.
window.selectRange = needle => {
    const value = text()
    const index = value.indexOf(needle)
    if (index < 0) return false
    const doc = session.getDocument()
    const start = doc.indexToPosition(index)
    const end = doc.indexToPosition(index + needle.length)
    const selection = session.getSelection()
    selection.setSelectionAnchor(start.row, start.column)
    selection.selectTo(end.row, end.column)
    editor.focus()
    // Programmatic selection changes do not run Ace's end-of-operation
    // reset, so mirror the range into the hidden textarea now as real input
    // would; the engine reads Ace's session, not this mirror.
    editor.textInput?.resetSelection?.()
    return true
}
window.ready = true
