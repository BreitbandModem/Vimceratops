// A Slack-like Quill composer. Slack historically used Quill for its message
// composer; the Delta model and inline code formatting are the useful part
// here, not the surrounding application chrome.
import Quill from "quill"

const quill = new Quill(document.getElementById("editor"), {
    theme: "snow",
    modules: { toolbar: false },
})

const initialContents = [
    { insert: "hello " },
    { insert: "code", attributes: { code: true } },
    { insert: " world\n" },
    { insert: "second line\n" },
]

quill.setContents(initialContents)

/** Turn the matrix's plain fixture into one Delta line per block. */
const contentsFor = text =>
    text.split("\n").map(line => ({ insert: line + "\n" }))

window.quill = quill
window.docJSON = () => JSON.stringify(quill.getContents())
window.docText = () => quill.getText()
window.selectionJSON = () => JSON.stringify(quill.getSelection())
window.caret = () => quill.getSelection()?.index ?? 0
window.range = () => {
    const selection = quill.getSelection()
    if (!selection) return { anchor: 0, focus: 0, text: "" }
    const text = quill.getText(selection.index, selection.length)
    // Quill reports only index/length, so recover the active end from the
    // native DOM selection; visual backward motions and `o` depend on it.
    const dom = document.getSelection()
    let backward = false
    if (dom?.anchorNode && dom.focusNode) {
        const probe = document.createRange()
        probe.setStart(dom.anchorNode, dom.anchorOffset)
        probe.collapse(true)
        backward = probe.comparePoint(dom.focusNode, dom.focusOffset) < 0
    }
    return backward
        ? { anchor: selection.index + selection.length, focus: selection.index, text }
        : { anchor: selection.index, focus: selection.index + selection.length, text }
}
window.kind = "rich"
window.reset = (text = null) => {
    quill.setContents(text === null ? initialContents : contentsFor(text))
    quill.history.clear()
    quill.setSelection(0, 0, "silent")
    quill.focus()
    return true
}
window.placeAt = (needle, offset = 0) => {
    const index = quill.getText().indexOf(needle)
    if (index < 0) return false
    quill.setSelection(index + offset, 0, "silent")
    quill.focus()
    return true
}
window.ready = true
