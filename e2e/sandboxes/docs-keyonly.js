// Google Docs' accessibility mirror: the editable surface is a hidden key-only
// iframe. The matrix contract is exposed on the top window and delegates to
// the frame so the shared cases can read its text and selection.
const mount = document.getElementById("editor")

const frame = document.createElement("iframe")
frame.id = "docs-frame"
frame.className = "docs-texteventtarget-iframe"
frame.src = "/assets/docs/mirror.html"
frame.style.cssText =
    "width: 480px; height: 180px; border: 1px solid #888;"
mount.append(frame)

const initial = "alpha beta gamma\nsecond line\nthird line"

const doc = () => frame.contentDocument
const win = () => frame.contentWindow
const mirror = () => doc()?.getElementById("mirror")
const blocks = () => Array.from(mirror()?.children ?? [])
const lineText = block => block?.textContent ?? ""
const text = () => blocks().map(lineText).join("\n")

const blockStart = index =>
    blocks().slice(0, index).reduce((sum, block) => sum + lineText(block).length + 1, 0)

function locate(node) {
    const all = blocks()
    for (let index = 0; index < all.length; index++) {
        const block = all[index]
        if (block === node || block.contains(node)) return { index, block }
    }
    return null
}

function offsetOf(node, offset) {
    const root = mirror()
    if (!root) return 0
    if (node === root) {
        const all = blocks()
        if (!all.length) return 0
        const index = Math.max(0, Math.min(offset, all.length))
        return index >= all.length ? text().length : blockStart(index)
    }
    const found = locate(node)
    if (!found) return 0
    const base = blockStart(found.index)
    if (node === found.block) {
        let total = 0
        for (let i = 0; i < offset && i < node.childNodes.length; i++)
            total += node.childNodes[i].textContent?.length ?? 0
        return base + total
    }
    return base + Math.min(offset, node.textContent?.length ?? 0)
}

function pointAt(offset) {
    const all = blocks()
    let remaining = Math.max(0, offset)
    for (const block of all) {
        const length = lineText(block).length
        if (remaining <= length) {
            const node = block.firstChild
            if (node?.nodeType === Node.TEXT_NODE) return [node, remaining]
            return [block, 0]
        }
        remaining -= length + 1
    }
    const last = all[all.length - 1]
    if (!last) return [mirror(), 0]
    const node = last.firstChild
    return node?.nodeType === Node.TEXT_NODE
        ? [node, node.textContent.length]
        : [last, 0]
}

const setCaret = (node, offset) => {
    const root = mirror()
    if (!root) return false
    root.focus()
    doc().getSelection().setBaseAndExtent(node, offset, node, offset)
    return true
}

const ends = () => {
    const selection = doc()?.getSelection()
    if (!selection?.anchorNode || !selection.focusNode)
        return { anchor: 0, focus: 0 }
    return {
        anchor: offsetOf(selection.anchorNode, selection.anchorOffset),
        focus: offsetOf(selection.focusNode, selection.focusOffset),
    }
}

window.kind = "rich"
window.docJSON = () => JSON.stringify(blocks().map(lineText))
window.docText = text
window.selectionJSON = () => JSON.stringify(ends())
window.caret = () => ends().focus
window.range = () => {
    const { anchor, focus } = ends()
    return {
        anchor,
        focus,
        text: text().slice(Math.min(anchor, focus), Math.max(anchor, focus)),
    }
}
window.reset = (value = null) => {
    const root = mirror()
    if (!root) return false
    root.replaceChildren()
    for (const line of String(value === null ? initial : value).split("\n")) {
        const block = document.createElement("div")
        if (line) block.textContent = line
        else block.append(doc().createElement("br"))
        root.append(block)
    }
    const [node, offset] = pointAt(0)
    return setCaret(node, offset)
}
window.placeAt = (needle, offset = 0) => {
    const index = text().indexOf(needle)
    if (index < 0) return false
    const [node, at] = pointAt(index + offset)
    return setCaret(node, at)
}
window.selectRange = needle => {
    const index = text().indexOf(needle)
    if (index < 0) return false
    const [startNode, startOffset] = pointAt(index)
    const [endNode, endOffset] = pointAt(index + needle.length)
    mirror().focus()
    doc().getSelection().setBaseAndExtent(
        startNode, startOffset, endNode, endOffset)
    return true
}

frame.addEventListener("load", () => {
    window.ready = true
})
