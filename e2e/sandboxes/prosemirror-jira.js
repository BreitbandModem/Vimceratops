// A Jira-like ProseMirror document: an ADF-ish schema whose inline code mark
// renders as Atlassian's <span class="code">, a list, and Jira's backtick
// input rule that turns `text` into the code mark.
import { Schema } from "prosemirror-model"
import { EditorState, TextSelection } from "prosemirror-state"
import { EditorView } from "prosemirror-view"
import { history, undo, redo } from "prosemirror-history"
import { keymap } from "prosemirror-keymap"
import { baseKeymap, chainCommands, createParagraphNear, liftEmptyBlock, newlineInCode, splitBlock } from "prosemirror-commands"
import {
    ellipsis,
    emDash,
    InputRule,
    inputRules,
    smartQuotes,
} from "prosemirror-inputrules"
import { schema as basicSchema } from "prosemirror-schema-basic"
import { addListNodes, splitListItem } from "prosemirror-schema-list"

/** Jira's backtick input rule: typing `text` removes both backticks and
 * marks the content, leaving the caret after it. */
function markInputRule(regexp, markType) {
    return new InputRule(regexp, (state, match, start, end) => {
        const content = match[2]
        const open = start + match[0].indexOf("`")
        const contentStart = start + match[0].indexOf(content)
        const contentEnd = contentStart + content.length
        const tr = state.tr.delete(contentEnd, end).delete(open, contentStart)
        tr.addMark(open, open + content.length, markType.create())
        tr.removeStoredMark(markType)
        return tr
    })
}

const nodes = addListNodes(
    basicSchema.spec.nodes,
    "paragraph block*",
    "block",
)
const marks = basicSchema.spec.marks.addToEnd("jiraCode", {
    parseDOM: [{ tag: "span.code" }, { tag: "code" }, { tag: "tt" }],
    toDOM() {
        return ["span", { class: "code", spellcheck: "false" }, 0]
    },
})
const schema = new Schema({ nodes, marks })

/** Jira's Shift+Enter inserts a soft break, and Enter at the end of a list
 * item starts the next item rather than a second paragraph inside it. */
function hardBreak(state, dispatch) {
    if (dispatch) {
        const tr = state.tr.replaceSelectionWith(schema.nodes.hard_break.create())
        dispatch(tr.scrollIntoView())
    }
    return true
}

const editorKeymap = keymap({
    "Shift-Enter": hardBreak,
    Enter: chainCommands(
        newlineInCode,
        createParagraphNear,
        liftEmptyBlock,
        splitListItem(schema.nodes.list_item),
        splitBlock,
    ),
})

const doc = schema.node("doc", null, [
    schema.node("heading", { level: 2 }, schema.text("Release notes")),
    schema.node("paragraph", null, [
        schema.text("Change the "),
        schema.text("code", [schema.marks.jiraCode.create()]),
    ]),
    schema.node("paragraph", null, schema.text("Type here ")),
    schema.node("bullet_list", null, [
        schema.node("list_item", null, [
            schema.node("paragraph", null, schema.text("first item")),
        ]),
        schema.node("list_item", null, [
            schema.node("paragraph", null, schema.text("second item")),
        ]),
    ]),
])

const plugins = [
    history(),
    inputRules({
        rules: [
            markInputRule(
                /(?:^|\s)((?:`)([^`]+)(?:`))$/,
                schema.marks.jiraCode,
            ),
            ...smartQuotes,
            ellipsis,
            emDash,
        ],
    }),
    keymap({ "Mod-z": undo, "Mod-y": redo, "Mod-Shift-z": redo }),
    editorKeymap,
    keymap(baseKeymap),
]

const stateFor = document => EditorState.create({ doc: document, plugins })

/** Turn the matrix's plain two-or-more-line fixture into paragraphs. */
function docFromText(text) {
    return schema.node("doc", null, text.split("\n").map(line =>
        schema.node("paragraph", null, line ? schema.text(line) : [])))
}

const view = new EditorView(document.getElementById("editor"), {
    state: stateFor(doc),
    attributes: { id: "pm-editor" },
})

/** Put the ProseMirror caret inside the first text node containing needle. */
window.placeAt = (needle, offset = 0) => {
    const walker = document.createTreeWalker(view.dom, NodeFilter.SHOW_TEXT)
    let node
    while ((node = walker.nextNode())) {
        const index = node.textContent.indexOf(needle)
        if (index < 0) continue
        const pos = view.posAtDOM(node, index + offset)
        view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, pos)))
        view.focus()
        // Publish the new selection to the DOM immediately. ProseMirror
        // normally does this on its next frame; the block model reads the
        // DOM selection, so a motion sent straight after this would otherwise
        // act on the previous caret.
        const selection = view.state.selection
        const start = view.domAtPos(selection.from)
        const end = view.domAtPos(selection.to)
        window.getSelection().setBaseAndExtent(
            start.node, start.offset, end.node, end.offset)
        return true
    }
    return false
}

window.view = view
window.docJSON = () => JSON.stringify(view.state.doc.toJSON())
// Node.textContent has no block separator; the Vim line model wants newlines.
// Hard breaks are leaves, so they need the leaf-text separator too.
window.docText = () =>
    view.state.doc.textBetween(0, view.state.doc.content.size, "\n", "\n")
window.selectionJSON = () => JSON.stringify(view.state.selection.toJSON())
const textOffset = pos =>
    view.state.doc.textBetween(0, pos, "\n", "\n").length
window.caret = () => textOffset(view.state.selection.head)
window.range = () => {
    const selection = view.state.selection
    const from = Math.min(selection.from, selection.to)
    const to = Math.max(selection.from, selection.to)
    return {
        anchor: textOffset(selection.anchor),
        focus: textOffset(selection.head),
        text: view.state.doc.textBetween(from, to, "\n", "\n"),
    }
}
window.kind = "rich"
window.reset = (text = null) => {
    view.updateState(stateFor(text === null ? doc : docFromText(text)))
    view.focus()
    return true
}
window.undo = () => undo(view.state, view.dispatch)
window.redo = () => redo(view.state, view.dispatch)
window.ready = true
