// A plain contenteditable with no framework: one block per line, text nodes
// inside. It is the DOM shape most hand-rolled editors expose, and it makes
// the matrix read a contenteditable that has no model to reconcile.
const mount = document.getElementById("editor")

const root = document.createElement("div")
root.id = "ce-plain"
root.contentEditable = "true"
root.style.cssText =
    "width: 480px; min-height: 120px; padding: 8px; font: 14px/1.5 ui-monospace, monospace; white-space: pre-wrap;"
mount.append(root)

const initial = "hello code world\nsecond line"

const lines = () => Array.from(root.children)

const lineText = line => {
    if (!line) return ""
    return line.textContent ?? ""
}

const text = () => lines().map(lineText).join("\n")

/** Text offset of a line. Newlines sit between blocks, so line i starts one
 * past the sum of the previous lines' lengths. */
const lineStart = index =>
    lines().slice(0, index).reduce((sum, line) => sum + lineText(line).length + 1, 0)

function locate(node) {
    const all = lines()
    if (node === root) return { index: 0, line: all[0] ?? null }
    for (let index = 0; index < all.length; index++) {
        const line = all[index]
        if (line === node || line.contains(node)) return { index, line }
    }
    return null
}

function offsetOf(node, offset) {
    const found = locate(node)
    if (!found) return 0
    const base = lineStart(found.index)
    if (node === found.line) {
        // Element boundary: treat the child index as a text offset by
        // summing the text before it.
        let total = 0
        for (let i = 0; i < offset && i < node.childNodes.length; i++)
            total += node.childNodes[i].textContent?.length ?? 0
        return base + total
    }
    return base + Math.min(offset, node.textContent?.length ?? 0)
}

function pointAt(offset) {
    const all = lines()
    let remaining = Math.max(0, offset)
    for (let index = 0; index < all.length; index++) {
        const line = all[index]
        const length = lineText(line).length
        if (remaining <= length) {
            const node = line.firstChild
            if (node?.nodeType === Node.TEXT_NODE) return [node, remaining]
            return [line, 0]
        }
        remaining -= length + 1
    }
    const last = all[all.length - 1]
    if (!last) return [root, 0]
    const node = last.firstChild
    return node?.nodeType === Node.TEXT_NODE
        ? [node, node.textContent.length]
        : [last, 0]
}

function setCaret(node, offset) {
    root.focus()
    const selection = document.getSelection()
    selection.setBaseAndExtent(node, offset, node, offset)
}

const ends = () => {
    const selection = document.getSelection()
    if (!selection?.anchorNode || !selection.focusNode)
        return { anchor: 0, focus: 0 }
    return {
        anchor: offsetOf(selection.anchorNode, selection.anchorOffset),
        focus: offsetOf(selection.focusNode, selection.focusOffset),
    }
}

window.kind = "rich"
window.docJSON = () => JSON.stringify(lines().map(lineText))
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
    const source = value === null ? initial : value
    root.replaceChildren()
    for (const line of String(source).split("\n")) {
        const block = document.createElement("div")
        if (line) block.textContent = line
        else block.append(document.createElement("br"))
        root.append(block)
    }
    const [node, offset] = pointAt(0)
    setCaret(node, offset)
    return true
}
window.placeAt = (needle, offset = 0) => {
    const index = text().indexOf(needle)
    if (index < 0) return false
    const [node, at] = pointAt(index + offset)
    setCaret(node, at)
    return true
}
window.selectRange = needle => {
    const index = text().indexOf(needle)
    if (index < 0) return false
    const [startNode, startOffset] = pointAt(index)
    const [endNode, endOffset] = pointAt(index + needle.length)
    root.focus()
    document.getSelection().setBaseAndExtent(
        startNode, startOffset, endNode, endOffset)
    return true
}
window.reset()
window.ready = true
