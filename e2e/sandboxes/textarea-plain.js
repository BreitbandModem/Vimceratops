// A plain <textarea>: the most common editor surface on the web, with no
// framework and no model beyond the DOM value/selection API. It is
// deliberately not a rich editor: the matrix must prove ordinary fields work.
const mount = document.getElementById("editor")

const area = document.createElement("textarea")
area.id = "plain-textarea"
area.rows = 8
area.cols = 48
area.style.cssText =
    "width: 480px; height: 180px; font: 14px/1.5 ui-monospace, monospace;"
mount.append(area)

const initial = "hello code world\nsecond line"

const text = () => area.value

/** Selection ends in model coordinates, direction included. */
const ends = () => {
    const start = area.selectionStart ?? 0
    const end = area.selectionEnd ?? 0
    const backward = area.selectionDirection === "backward"
    return backward
        ? { anchor: end, focus: start }
        : { anchor: start, focus: end }
}

window.kind = "plain"
window.docJSON = () => JSON.stringify(text())
window.docText = text
window.selectionJSON = () => JSON.stringify(ends())
window.caret = () => area.selectionEnd ?? 0
window.range = () => {
    const { anchor, focus } = ends()
    return {
        anchor,
        focus,
        text: text().slice(Math.min(anchor, focus), Math.max(anchor, focus)),
    }
}
window.reset = (value = null) => {
    area.value = value === null ? initial : value
    area.scrollTop = 0
    area.focus()
    area.setSelectionRange(0, 0)
    return true
}
window.placeAt = (needle, offset = 0) => {
    const index = text().indexOf(needle)
    if (index < 0) return false
    const at = index + offset
    area.focus()
    area.setSelectionRange(at, at)
    return true
}
// The page owns its selection through the textarea API; the mouse case asks
// the page to model the drag rather than setting a DOM Range that a textarea
// would ignore.
window.selectRange = needle => {
    const index = text().indexOf(needle)
    if (index < 0) return false
    area.focus()
    area.setSelectionRange(index, index + needle.length, "forward")
    return true
}
window.ready = true
