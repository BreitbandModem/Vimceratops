// A list-schema contenteditable: lines are <li> units inside a <ul>, and the
// page handles Tab/Shift+Tab by nesting and lifting items. That is the shape
// >>/<< and visual >/< need; the Vim layer dispatches the page's own key.
const mount = document.getElementById("editor")

const root = document.createElement("div")
root.id = "list-editor"
root.contentEditable = "true"
root.style.cssText =
    "width: 480px; min-height: 120px; font: 14px/1.5 ui-monospace, monospace; white-space: pre-wrap;"
mount.append(root)

const initial = "alpha beta gamma\nsecond line\nthird line"

const blocks = () => Array.from(root.querySelectorAll("li"))
/** Only the item's own text, not a nested list's items. */
const textOf = block => {
    if (!block) return ""
    let text = ""
    for (const child of block.childNodes) {
        if (child.nodeType === Node.TEXT_NODE) text += child.textContent
        else if (child.nodeType === Node.ELEMENT_NODE &&
            child.nodeName !== "UL" && child.nodeName !== "OL")
            text += child.textContent ?? ""
    }
    return text
}
const text = () => blocks().map(textOf).join("\n")

const blockStart = index =>
    blocks().slice(0, index).reduce((sum, block) => sum + textOf(block).length + 1, 0)

function locate(node) {
    const all = blocks()
    let found = null
    for (let index = 0; index < all.length; index++) {
        const block = all[index]
        // Later (nested) items win over their ancestors.
        if (block === node || block.contains(node)) found = { index, block }
    }
    return found
}

function offsetOf(node, offset) {
    const all = blocks()
    // A line-selection endpoint can be the list (or the editor root) at a
    // child offset. Map that child to the first block it contains.
    if (node.nodeType === Node.ELEMENT_NODE &&
        !all.includes(node) && all.some(block => node.contains(block))) {
        const child = node.childNodes[offset]
        if (!child) return text().length
        const index = all.findIndex(block =>
            block === child || child.contains(block))
        return index < 0 ? text().length : blockStart(index)
    }
    if (node === root) {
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
        const length = textOf(block).length
        if (remaining <= length) {
            const node = block.firstChild
            if (node?.nodeType === Node.TEXT_NODE) return [node, remaining]
            return [block, 0]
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
    document.getSelection().setBaseAndExtent(node, offset, node, offset)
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

/** Indent the caret's item under its previous sibling, or lift it out of its
 * parent item, exactly as a list editor's Tab and Shift-Tab do. */
function listKey(shift) {
    const selection = document.getSelection()
    const node = selection?.focusNode
    const element = node?.nodeType === Node.ELEMENT_NODE
        ? node
        : node?.parentElement
    const item = element?.closest("li")
    if (!item || !root.contains(item)) return false
    if (shift) {
        const parent = item.parentElement?.closest("li")
        if (!parent) return false
        parent.after(item)
        if (!parent.querySelector("li")) parent.querySelector("ul")?.remove()
    } else {
        const previous = item.previousElementSibling
        if (!previous || previous.nodeName !== "LI") return false
        let list = previous.querySelector(":scope > ul")
        if (!list) {
            list = document.createElement("ul")
            previous.append(list)
        }
        list.append(item)
    }
    const textNode = item.firstChild?.nodeType === Node.TEXT_NODE
        ? item.firstChild
        : null
    if (textNode) setCaret(textNode, 0)
    else setCaret(item, 0)
    return true
}

root.addEventListener("keydown", event => {
    if (event.key === "Enter") {
        const selection = document.getSelection()
        const node = selection?.focusNode
        const element = node?.nodeType === Node.ELEMENT_NODE
            ? node
            : node?.parentElement
        const item = element?.closest("li")
        if (!item || !root.contains(item)) return
        // Opening a line above puts the caret at the item's start; opening
        // below puts it at the end. A list editor splits into a new item on
        // either side, so the new line has a unit of its own.
        const at = selection?.focusNode?.nodeType === Node.TEXT_NODE
            ? selection.focusOffset
            : 0
        const next = document.createElement("li")
        next.append(document.createElement("br"))
        if (at === 0) item.before(next)
        else item.after(next)
        event.preventDefault()
        next.focus()
        setCaret(next, 0)
        return
    }
    if (event.key !== "Tab") return
    if (!listKey(event.shiftKey)) return
    event.preventDefault()
})

window.kind = "rich"
window.docJSON = () => JSON.stringify(blocks().map(block => {
    let depth = 0
    for (let parent = block.parentElement?.closest("li");
        parent; parent = parent.parentElement?.closest("li")) depth++
    return { text: textOf(block), depth }
}))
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
    const list = document.createElement("ul")
    for (const line of String(source).split("\n")) {
        const item = document.createElement("li")
        if (line) item.textContent = line
        else item.append(document.createElement("br"))
        list.append(item)
    }
    root.append(list)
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
