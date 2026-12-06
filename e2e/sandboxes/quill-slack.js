// A Slack-like Quill composer. Slack historically used Quill for its message
// composer; the Delta model and inline code formatting are the useful part
// here, not the surrounding application chrome.
import Quill from "quill"

const quill = new Quill(document.getElementById("editor"), {
    theme: "snow",
    modules: { toolbar: false },
})

quill.setContents([
    { insert: "hello " },
    { insert: "code", attributes: { code: true } },
    { insert: " world\n" },
    { insert: "second line\n" },
])

window.quill = quill
window.docJSON = () => JSON.stringify(quill.getContents())
window.docText = () => quill.getText()
window.selectionJSON = () => JSON.stringify(quill.getSelection())
window.placeAt = (needle, offset = 0) => {
    const index = quill.getText().indexOf(needle)
    if (index < 0) return false
    quill.setSelection(index + offset, 0, "silent")
    quill.focus()
    return true
}
window.ready = true
