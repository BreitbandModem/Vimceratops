// A single-line <input type="text">: a query bar, browser address-like field
// or search box. It has no lines, paragraphs or document walk, which the
// registry declares so the matrix skips those cases by surface.
const mount = document.getElementById("editor")

const input = document.createElement("input")
input.type = "text"
input.id = "single-input"
input.value = "alpha beta gamma"
input.style.cssText =
    "width: 480px; font: 14px/1.5 ui-monospace, monospace;"
mount.append(input)

const text = () => input.value

const ends = () => {
    const start = input.selectionStart ?? 0
    const end = input.selectionEnd ?? 0
    const backward = input.selectionDirection === "backward"
    return backward
        ? { anchor: end, focus: start }
        : { anchor: start, focus: end }
}

window.kind = "plain"
window.docJSON = () => JSON.stringify(text())
window.docText = text
window.selectionJSON = () => JSON.stringify(ends())
window.caret = () => input.selectionEnd ?? 0
window.range = () => {
    const { anchor, focus } = ends()
    return {
        anchor,
        focus,
        text: text().slice(Math.min(anchor, focus), Math.max(anchor, focus)),
    }
}
window.reset = (value = null) => {
    input.value = value === null
        ? "alpha beta gamma"
        : String(value).replace(/[\r\n]+/g, " ")
    input.focus()
    input.setSelectionRange(0, 0)
    return true
}
window.placeAt = (needle, offset = 0) => {
    const index = text().indexOf(needle)
    if (index < 0) return false
    const at = index + offset
    input.focus()
    input.setSelectionRange(at, at)
    return true
}
window.selectRange = needle => {
    const index = text().indexOf(needle)
    if (index < 0) return false
    input.focus()
    input.setSelectionRange(index, index + needle.length, "forward")
    return true
}
window.ready = true
