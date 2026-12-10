// A Lexical rich-text editor: Meta's framework (Threads, Facebook), with
// history and a list plugin. Lexical reconciles its own DOM after every
// update, so selection and input behaviour are the useful part here.
import {
    $createParagraphNode,
    $createRangeSelection,
    $createTextNode,
    $getNodeByKey,
    $getRoot,
    $getSelection,
    $isElementNode,
    $isRangeSelection,
    $isTextNode,
    $setSelection,
    createEditor,
} from "lexical"
import { HeadingNode, QuoteNode, registerRichText } from "@lexical/rich-text"
import { ListItemNode, ListNode, registerList } from "@lexical/list"
import { createEmptyHistoryState, registerHistory } from "@lexical/history"

const host = document.getElementById("editor")
const root = document.createElement("div")
root.id = "lex-editor"
root.className = "lexical-editor"
root.setAttribute("contenteditable", "true")
root.setAttribute("role", "textbox")
root.setAttribute("aria-multiline", "true")
root.spellcheck = false
host.append(root)

const initial = "hello code world\nsecond line"
const history = createEmptyHistoryState()
const editor = createEditor({
    namespace: "vimceratops-sandbox",
    nodes: [HeadingNode, QuoteNode, ListNode, ListItemNode],
})
registerRichText(editor)
registerList(editor)
registerHistory(editor, history, 400)
editor.setRootElement(root)

function setDocument(text) {
    editor.update(() => {
        const value = $getRoot()
        value.clear()
        for (const line of text.split("\n")) {
            const paragraph = $createParagraphNode()
            if (line) paragraph.append($createTextNode(line))
            value.append(paragraph)
        }
        value.select(0, 0)
    }, { discrete: true })
}

function clearHistory() {
    history.current = null
    history.undoStack.length = 0
    history.redoStack.length = 0
}

setDocument(initial)

// Lexical separates block children with a double line break in its plain
// text; the Vim model uses one newline per line, so read line by line.
const lines = () => editor.getEditorState().read(() =>
    $getRoot().getChildren().map(node => node.getTextContent()))

const text = () => lines().join("\n")

/** Convert a single-newline offset into Lexical's double-newline root text. */
function lexicalOffset(value, target) {
    const parts = value.split("\n")
    let remaining = target
    let offset = 0
    for (let index = 0; index < parts.length; index++) {
        const length = parts[index].length
        if (remaining <= length) return offset + remaining
        remaining -= length + 1
        offset += length + 2
    }
    return offset
}

/** Global offset of a Lexical point in the single-newline model. */
function pointOffset(point) {
    const node = $getNodeByKey(point.key)
    if (!node) return 0
    let top = node
    while (top.getParent() && top.getParent() !== $getRoot())
        top = top.getParent()
    let total = 0
    for (const child of $getRoot().getChildren()) {
        if (child === top) break
        total += child.getTextContent().length + 1
    }
    let within = 0
    let current = node
    while (current && current !== top) {
        let sibling = current.getPreviousSibling()
        while (sibling) {
            within += sibling.getTextContent().length
            sibling = sibling.getPreviousSibling()
        }
        current = current.getParent()
    }
    if (node === top || $isElementNode(node)) {
        const children = node.getChildren()
        for (let index = 0;
            index < point.offset && index < children.length;
            index++)
            within += children[index].getTextContent().length
    } else if ($isTextNode(node)) {
        within += point.offset
    }
    return total + within
}

window.editor = editor
window.docJSON = () => JSON.stringify(editor.getEditorState().toJSON())
window.docText = text
window.caret = () => editor.getEditorState().read(() => {
    const selection = $getSelection()
    return $isRangeSelection(selection) ? pointOffset(selection.focus) : 0
})
window.range = () => editor.getEditorState().read(() => {
    const selection = $getSelection()
    if (!$isRangeSelection(selection))
        return { anchor: 0, focus: 0, text: "" }
    const anchor = pointOffset(selection.anchor)
    const focus = pointOffset(selection.focus)
    const value = $getRoot().getChildren()
        .map(node => node.getTextContent()).join("\n")
    return {
        anchor,
        focus,
        text: value.slice(Math.min(anchor, focus), Math.max(anchor, focus)),
    }
})
window.selectionJSON = () => editor.getEditorState().read(() => {
    const selection = $getSelection()
    if (!$isRangeSelection(selection)) return JSON.stringify(null)
    return JSON.stringify({
        anchor: selection.anchor.offset,
        focus: selection.focus.offset,
        text: selection.getTextContent(),
    })
})
window.kind = "rich"
window.reset = (value = null) => {
    setDocument(value === null ? initial : value)
    clearHistory()
    editor.focus()
    return true
}
window.placeAt = (needle, offset = 0) => {
    const value = text()
    const index = value.indexOf(needle)
    if (index < 0) return false
    const target = lexicalOffset(value, index + offset)
    editor.update(() => {
        // Element.select() takes a child index, not a text offset: walk the
        // text nodes and place a range selection at the real point. Block
        // children are separated by Lexical's double line break.
        const children = $getRoot().getChildren()
        let remaining = target
        for (let index = 0; index < children.length; index++) {
            for (const node of children[index].getAllTextNodes()) {
                const length = node.getTextContentSize()
                if (remaining <= length) {
                    const selection = $createRangeSelection()
                    selection.anchor.set(node.getKey(), remaining, "text")
                    selection.focus.set(node.getKey(), remaining, "text")
                    $setSelection(selection)
                    return
                }
                remaining -= length
            }
            if (index < children.length - 1) remaining -= 2
        }
    }, { discrete: true })
    editor.focus()
    return true
}
window.ready = true
