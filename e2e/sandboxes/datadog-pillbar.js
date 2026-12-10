// A Datadog-like Druids rich search bar: one contenteditable line whose
// tokens are pills. Each pill has an editable value, a word joiner and a
// non-editable remove control (which a real site reveals on hover). The page
// owns its text through beforeinput; deleting a pill's whole value removes
// the empty pill, exactly as typing the last character away would.

const root = document.createElement("div")
root.id = "dd-editor"
root.className = "rich-search-bar"
root.setAttribute("contenteditable", "true")
root.setAttribute("role", "combobox")
root.setAttribute("aria-autocomplete", "list")
root.spellcheck = false
document.getElementById("editor").append(root)

const initial = "service:web status:error"

const chromeSelector = '[contenteditable="false"]'
const invisibleText = /^[\u200b\u2060]+$/

const isChrome = node => {
    const element = node.nodeType === Node.ELEMENT_NODE
        ? node
        : node.parentElement
    return !!element?.closest(chromeSelector)
}

const isInvisible = node =>
    node.nodeType === Node.TEXT_NODE && invisibleText.test(node.textContent)

/** Visible text nodes in document order, skipping chrome and joiners. */
function textNodes(within = root, nodes = []) {
    for (const child of within.childNodes) {
        if (isChrome(child) || isInvisible(child)) continue
        if (child.nodeType === Node.TEXT_NODE) {
            if (child.textContent.length) nodes.push(child)
            continue
        }
        if (child.nodeType === Node.ELEMENT_NODE) textNodes(child, nodes)
    }
    return nodes
}

const textOf = (within = root) =>
    textNodes(within).map(node => node.textContent).join("")

const visibleText = () => textOf(root)

/** Visible-text offset of a DOM boundary. */
function offsetOf(container, offset) {
    let total = 0
    let done = false
    const whole = node => {
        if (node.nodeType === Node.TEXT_NODE) {
            if (!isChrome(node) && !isInvisible(node)) total += node.textContent.length
            return
        }
        if (node.nodeType !== Node.ELEMENT_NODE || isChrome(node)) return
        for (const child of node.childNodes) whole(child)
    }
    const walk = node => {
        if (done) return
        if (node === container) {
            if (node.nodeType === Node.TEXT_NODE) {
                total += Math.min(offset, node.textContent.length)
            } else if (node.nodeType === Node.ELEMENT_NODE) {
                for (let i = 0; i < offset && i < node.childNodes.length; i++)
                    whole(node.childNodes[i])
            }
            done = true
            return
        }
        if (node.nodeType === Node.TEXT_NODE) {
            if (!isChrome(node) && !isInvisible(node)) total += node.textContent.length
            return
        }
        if (node.nodeType !== Node.ELEMENT_NODE || isChrome(node)) return
        for (const child of node.childNodes) {
            walk(child)
            if (done) return
        }
    }
    walk(root)
    return total
}

/** DOM point for a visible-text offset. At a boundary prefer the next text
 * node, so a caret at a pill's first character is anchored inside the pill
 * rather than at the end of the space before it. */
function pointAt(offset) {
    let remaining = offset
    const nodes = textNodes()
    for (let index = 0; index < nodes.length; index++) {
        const node = nodes[index]
        const length = node.textContent.length
        if (remaining < length) return [node, remaining]
        if (remaining === length) {
            if (index === nodes.length - 1) return [node, length]
            remaining = 0
            continue
        }
        remaining -= length
    }
    const last = nodes[nodes.length - 1]
    return last ? [last, last.textContent.length] : [root, 0]
}

function caretOffset() {
    const selection = document.getSelection()
    if (!selection?.focusNode) return 0
    return offsetOf(selection.focusNode, selection.focusOffset)
}

function setCaret(node, offset) {
    root.focus()
    const selection = document.getSelection()
    selection.setBaseAndExtent(node, offset, node, offset)
}

// --- page-owned history ---------------------------------------------------

const undoStack = []
const redoStack = []

function snapshot() {
    undoStack.push({
        nodes: Array.from(root.childNodes, node => node.cloneNode(true)),
        offset: caretOffset(),
    })
    redoStack.length = 0
}

function currentState() {
    return {
        nodes: Array.from(root.childNodes, node => node.cloneNode(true)),
        offset: caretOffset(),
    }
}

function restore(entry) {
    root.textContent = ""
    for (const node of entry.nodes) root.append(node.cloneNode(true))
    const [node, offset] = pointAt(Math.min(entry.offset, visibleText().length))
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

// --- the pill model -------------------------------------------------------

function makePill(value) {
    const pill = document.createElement("span")
    pill.setAttribute("role", "listitem")
    pill.className = "pill"
    pill.dataset.value = value

    const span = document.createElement("span")
    span.className = "pill-value"
    span.textContent = value
    pill.append(span)

    const joiner = document.createElement("span")
    joiner.className = "word-joiner"
    joiner.textContent = "\u2060"
    pill.append(joiner)

    const remove = document.createElement("div")
    remove.className = "pill-remove"
    remove.setAttribute("contenteditable", "false")
    remove.setAttribute("role", "button")
    remove.setAttribute("aria-label", "Remove")
    remove.textContent = "\u00d7"
    pill.append(remove)
    return pill
}

function build(text) {
    root.textContent = ""
    const value = String(text ?? "").trim().replace(/\s+/g, " ")
    if (!value) {
        setCaret(root, 0)
        return
    }
    // A quoted phrase is one token even when it contains spaces.
    const tokens = value.match(/"[^"]*"|\S+/g) ?? []
    tokens.forEach((token, index) => {
        if (index) root.append(document.createTextNode(" "))
        root.append(makePill(token))
    })
    const [node, offset] = pointAt(0)
    setCaret(node, offset)
}

function removeEmptyPills() {
    // Deleting the last character of a pill removes the pill, as the real
    // search bar does after a normal text deletion.
    for (const pill of Array.from(root.querySelectorAll('[role="listitem"]')))
        if (!textOf(pill)) pill.remove()
}

function deleteSelection(inputType = "deleteContentBackward") {
    const selection = document.getSelection()
    if (!selection?.rangeCount) return
    let range = selection.getRangeAt(0).cloneRange()
    if (!root.contains(range.startContainer)) return
    const start = offsetOf(range.startContainer, range.startOffset)
    if (range.collapsed) {
        let begin = start
        let end = start
        if (/Backward/i.test(inputType)) begin = Math.max(0, start - 1)
        else if (/Forward/i.test(inputType)) end = Math.min(visibleText().length, start + 1)
        else return
        if (begin === end) return
        const [startNode, startOffset] = pointAt(begin)
        const [endNode, endOffset] = pointAt(end)
        range = document.createRange()
        range.setStart(startNode, startOffset)
        range.setEnd(endNode, endOffset)
    }
    range.deleteContents()
    removeEmptyPills()
    const [node, offset] = pointAt(Math.min(start, visibleText().length))
    setCaret(node, offset)
}

function replaceSelection(text) {
    const selection = document.getSelection()
    let range = selection?.rangeCount ? selection.getRangeAt(0).cloneRange() : null
    if (!range || !root.contains(range.startContainer)) {
        range = document.createRange()
        range.selectNodeContents(root)
        range.collapse(false)
    }
    const start = offsetOf(range.startContainer, range.startOffset)
    range.deleteContents()
    removeEmptyPills()
    const [node, offset] = pointAt(Math.min(start, visibleText().length))
    if (!text) {
        setCaret(node, offset)
        return
    }
    const inserted = document.createTextNode(text)
    if (node.nodeType === Node.TEXT_NODE) {
        const after = node.splitText(Math.min(offset, node.textContent.length))
        node.parentNode.insertBefore(inserted, after)
    } else {
        node.insertBefore(inserted, node.childNodes[offset] ?? null)
    }
    setCaret(inserted, inserted.textContent.length)
}

/** A selection that covers a pill's whole value. Datadog's editor consumes
 * a delete key for one of these but leaves the DOM alone, so the extension
 * has to fall through to its native channel. */
function selectionCoversWholePill() {
    const selection = document.getSelection()
    if (!selection?.rangeCount || selection.isCollapsed) return false
    const range = selection.getRangeAt(0)
    for (const pill of root.querySelectorAll('[role="listitem"]')) {
        const value = pill.querySelector(".pill-value")
        if (!value) continue
        const nodes = textNodes(value)
        const first = nodes[0]
        const last = nodes[nodes.length - 1]
        if (!first || !last) continue
        if (range.startContainer === first && range.startOffset === 0 &&
            range.endContainer === last && range.endOffset === last.length)
            return true
    }
    return false
}

// --- event channels -------------------------------------------------------

root.addEventListener("beforeinput", event => {
    // Trusted edits are the browser's; synthetic ones are the Vim layer
    // asking this page to apply an edit through its own model.
    if (event.isTrusted || !event.inputType?.startsWith("delete")) return
    event.preventDefault()
    // The real editor refuses a delete that covers a whole pill token.
    if (selectionCoversWholePill()) return
    snapshot()
    deleteSelection(event.inputType)
})

root.addEventListener("keydown", event => {
    if (!event.isTrusted && event.key === "Backspace" &&
        selectionCoversWholePill()) {
        // The real editor consumes this key and does nothing.
        event.preventDefault()
        return
    }
    if (!(event.ctrlKey || event.metaKey)) return
    const key = event.key.toLowerCase()
    if (key === "z" && !event.shiftKey) {
        event.preventDefault()
        undo()
    } else if ((key === "z" && event.shiftKey) || key === "y") {
        event.preventDefault()
        redo()
    }
})

const nativeExecCommand = typeof document.execCommand === "function"
    ? document.execCommand.bind(document)
    : () => false
document.execCommand = (command, showUI, value) => {
    switch (command) {
        case "insertText":
        case "insertReplacementText":
            snapshot()
            replaceSelection(value ?? "")
            return true
        case "delete":
            snapshot()
            deleteSelection("deleteContent")
            return true
        case "insertParagraph":
        case "insertLineBreak":
            // A query bar is one line.
            return false
        case "undo":
            return undo()
        case "redo":
            return redo()
        default:
            return nativeExecCommand(command, showUI, value)
    }
}

// --- sandbox contract -----------------------------------------------------

window.docText = () => visibleText()
window.docJSON = () =>
    JSON.stringify(Array.from(root.querySelectorAll('[role="listitem"]'))
        .map(pill => textOf(pill)))
window.caret = () => caretOffset()
window.range = () => {
    const selection = document.getSelection()
    if (!selection?.anchorNode)
        return { anchor: 0, focus: 0, text: "" }
    const anchor = offsetOf(selection.anchorNode, selection.anchorOffset)
    const focus = offsetOf(selection.focusNode, selection.focusOffset)
    return {
        anchor,
        focus,
        text: visibleText().slice(
            Math.min(anchor, focus), Math.max(anchor, focus)),
    }
}
window.selectionJSON = () => {
    const selection = document.getSelection()
    return JSON.stringify({
        anchor: selection?.anchorNode
            ? offsetOf(selection.anchorNode, selection.anchorOffset)
            : 0,
        focus: selection?.focusNode
            ? offsetOf(selection.focusNode, selection.focusOffset)
            : 0,
    })
}
window.kind = "rich"
window.reset = (text = null) => {
    build(text === null ? initial : text)
    undoStack.length = 0
    redoStack.length = 0
    return true
}
window.placeAt = (needle, offset = 0) => {
    const index = visibleText().indexOf(needle)
    if (index < 0) return false
    const [node, start] = pointAt(index + offset)
    setCaret(node, start)
    // Let focus/selectionchange settle before the next key reaches the page,
    // then put the caret back: an asynchronous focusout can otherwise move
    // the browser's target to the body between this call and the next key.
    return new Promise(resolve => setTimeout(() => {
        setCaret(node, start)
        resolve(true)
    }, 0))
}

window.reset()
window.ready = true
