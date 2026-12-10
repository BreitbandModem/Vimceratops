// A CodeMirror 6 editor with the standard basic setup: line numbers,
// history, default keymap. CM6 keeps its document in state and renders only
// the visible lines into a contenteditable, which is the pattern the Vim
// layer has to survive.
import { basicSetup } from "codemirror"
import { EditorState } from "@codemirror/state"
import { EditorView } from "@codemirror/view"

const initial = "hello code world\nsecond line"

const extensions = [
    basicSetup,
    EditorView.contentAttributes.of({
        id: "cm-content",
        spellcheck: "false",
        autocorrect: "off",
        autocapitalize: "off",
    }),
]

const view = new EditorView({
    parent: document.getElementById("editor"),
    state: EditorState.create({ doc: initial, extensions }),
})

const text = () => view.state.doc.toString()

const stateFor = doc => EditorState.create({ doc, extensions })

window.view = view
window.docJSON = () => JSON.stringify(view.state.doc.toJSON())
window.docText = text
window.selectionJSON = () => {
    const { anchor, head } = view.state.selection.main
    return JSON.stringify({ anchor, head })
}
window.caret = () => view.state.selection.main.head
window.range = () => {
    const selection = view.state.selection.main
    return {
        anchor: selection.anchor,
        focus: selection.head,
        text: view.state.sliceDoc(selection.from, selection.to),
    }
}
window.kind = "code"
window.reset = (value = null) => {
    view.setState(stateFor(value === null ? initial : value))
    view.focus()
    return true
}
window.placeAt = (needle, offset = 0) => {
    const index = text().indexOf(needle)
    if (index < 0) return false
    view.dispatch({
        selection: { anchor: index + offset },
        scrollIntoView: true,
    })
    view.focus()
    return true
}
// CM6 syncs its selection from the DOM, but a synthetic DOM selection over
// its rendered lines is not the same as its own range. Model the drag in
// state; the mouse test still sends the press/release pair.
window.selectRange = needle => {
    const value = text()
    const index = value.indexOf(needle)
    if (index < 0) return false
    view.dispatch({
        selection: { anchor: index, head: index + needle.length },
        scrollIntoView: true,
    })
    view.focus()
    return true
}
window.ready = true
