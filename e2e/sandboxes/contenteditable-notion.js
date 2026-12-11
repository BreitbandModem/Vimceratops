// A Notion-like multi-root document: units carry data-block-id and are also
// the editable leaves (data-content-editable-leaf). The whole document is one
// editing host, so a Vim line is a block unit and cross-block motions see the
// full document rather than one leaf at a time.
const mount = document.getElementById("editor")

const root = document.createElement("div")
root.id = "notion-root"
root.contentEditable = "true"
root.style.cssText =
    "width: 480px; min-height: 120px; font: 14px/1.5 ui-monospace, monospace; white-space: pre-wrap;"
mount.append(root)

const initial = "first notion block\nsecond notion block"

const blocks = () => Array.from(root.querySelectorAll("[data-block-id]"))
const textOf = block => block?.textContent ?? ""

const text = () => blocks().map(textOf).join("\n")

const blockStart = index =>
    blocks().slice(0, index).reduce((sum, block) => sum + textOf(block).length + 1, 0)

function locate(node) {
    const all = blocks()
    for (let index = 0; index < all.length; index++) {
        const block = all[index]
        if (block === node || block.contains(node)) return { index, block }
    }
    return null
}

function offsetOf(node, offset) {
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
        const length = textOf(block).length
        if (remaining <= length) {
            const node = block.firstChild
            if (node?.nodeType === Node.TEXT_NODE) return [block, node, remaining]
            return [block, block, 0]
        }
        remaining -= length + 1
    }
    const last = all[all.length - 1]
    if (!last) return [root, root, 0]
    const node = last.firstChild
    return node?.nodeType === Node.TEXT_NODE
        ? [last, node, node.textContent.length]
        : [last, last, 0]
}

function setCaret(node, offset) {
    root.focus()
    document.getSelection().setBaseAndExtent(node, offset, node, offset)
}

// --- page-owned history ---------------------------------------------------
// The real block editor owns undo/redo; model that so the Vim layer's native
// history path is exercised rather than Firefox's DOM history.

const undoStack = []
const redoStack = []

function snapshot() {
    undoStack.push({
        nodes: Array.from(root.childNodes, node => node.cloneNode(true)),
        offset: ends().focus,
    })
    redoStack.length = 0
}

function currentState() {
    return {
        nodes: Array.from(root.childNodes, node => node.cloneNode(true)),
        offset: ends().focus,
    }
}

function restore(entry) {
    root.replaceChildren(...entry.nodes.map(node => node.cloneNode(true)))
    const [, node, offset] = pointAt(Math.min(entry.offset, text().length))
    setCaret(node, offset)
}

function undo() {
    const entry = undoStack.pop()
    if (!entry) return false
    redoStack.push(currentState())
    restore(entry)
    return true
}

function redo() {
    const entry = redoStack.pop()
    if (!entry) return false
    undoStack.push(currentState())
    restore(entry)
    return true
}

root.addEventListener("beforeinput", event => {
    const edit = event.inputType?.startsWith("delete") ||
        event.inputType?.startsWith("insert")
    if (edit) snapshot()
})

const nativeExecCommand = typeof document.execCommand === "function"
    ? document.execCommand.bind(document)
    : () => false
document.execCommand = (command, showUI, value) => {
    switch (command) {
        case "undo":
            return undo()
        case "redo":
            return redo()
        case "insertText":
        case "insertReplacementText":
        case "delete":
            // Firefox does not fire beforeinput for execCommand edits.
            snapshot()
            return nativeExecCommand(command, showUI, value)
        default:
            return nativeExecCommand(command, showUI, value)
    }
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

window.kind = "block"
window.docJSON = () =>
    JSON.stringify(blocks().map(block => ({
        id: block.dataset.blockId,
        text: textOf(block),
    })))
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
    undoStack.length = 0
    redoStack.length = 0
    String(source).split("\n").forEach((line, index) => {
        const block = document.createElement("div")
        block.dataset.blockId = `block-${index}`
        block.dataset.contentEditableLeaf = "true"
        if (line) block.textContent = line
        else block.append(document.createElement("br"))
        root.append(block)
    })
    const [, node, offset] = pointAt(0)
    setCaret(node, offset)
    return true
}
window.placeAt = (needle, offset = 0) => {
    const index = text().indexOf(needle)
    if (index < 0) return false
    const [, node, at] = pointAt(index + offset)
    root.focus()
    document.getSelection().setBaseAndExtent(node, at, node, at)
    return true
}
window.selectRange = needle => {
    const index = text().indexOf(needle)
    if (index < 0) return false
    const [, startNode, startOffset] = pointAt(index)
    const [, endNode, endOffset] = pointAt(index + needle.length)
    root.focus()
    document.getSelection().setBaseAndExtent(
        startNode, startOffset, endNode, endOffset)
    return true
}

/** A line delete selects whole block units. A real block editor removes
 * those units instead of leaving an empty block behind, so consume the
 * synthetic Backspace and do the unit deletion here. Partial selections fall
 * through to the browser's own edit. */
root.addEventListener("keydown", event => {
    if (event.key !== "Backspace" && event.key !== "Delete") {
        if (event.ctrlKey || event.metaKey) {
            const key = event.key.toLowerCase()
            if (key === "z" && !event.shiftKey) {
                event.preventDefault()
                undo()
                return
            }
            if ((key === "z" && event.shiftKey) || key === "y") {
                event.preventDefault()
                redo()
                return
            }
        }
        return
    }
    if (event.defaultPrevented) return
    const selection = document.getSelection()
    if (!selection?.rangeCount) return
    const range = selection.getRangeAt(0)
    const all = blocks()
    let first = -1
    let last = -1
    if (range.startContainer === root && range.endContainer === root) {
        first = range.startOffset
        last = range.endOffset
    } else {
        const blockOf = node => {
            const element = node.nodeType === Node.ELEMENT_NODE
                ? node
                : node.parentElement
            return element?.closest("[data-block-id]") ?? null
        }
        const firstBlock = blockOf(range.startContainer)
        const lastBlock = blockOf(range.endContainer)
        if (!firstBlock || !lastBlock) return
        first = all.indexOf(firstBlock)
        last = all.indexOf(lastBlock)
        if (first === last &&
            range.startContainer === firstBlock &&
            range.endContainer === lastBlock &&
            range.startOffset === 0 &&
            range.endOffset === firstBlock.childNodes.length) {
            // A whole block selected as an element: dd arrives this way when
            // the focused editor is the block itself.
            last = first + 1
        } else {
            const startOffset = offsetOf(range.startContainer, range.startOffset) -
                blockStart(first)
            const endOffset = offsetOf(range.endContainer, range.endOffset) -
                blockStart(last)
            // Only whole units are ours; a partial character selection is not.
            if (startOffset > 0 || endOffset > 0) return
        }
    }
    if (first < 0 || last <= first) return
    event.preventDefault()
    snapshot()
    for (const block of all.slice(first, last)) block.remove()
    if (!blocks().length) {
        const block = document.createElement("div")
        block.dataset.blockId = "block-0"
        block.dataset.contentEditableLeaf = "true"
        block.append(document.createElement("br"))
        root.append(block)
        setCaret(block, 0)
        return
    }
    const [, node, offset] = pointAt(blockStart(Math.min(first, blocks().length - 1)))
    setCaret(node, offset)
})

window.reset()
window.ready = true
