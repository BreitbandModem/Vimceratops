// A Discord-like Slate editor: the composer framework Discord uses, with
// inline code, bold/italic marks and a mention-like inline element.
import React, { useEffect, useMemo } from "react"
import { createRoot } from "react-dom/client"
import {
    createEditor,
    Element as SlateElement,
    Node,
    Transforms,
} from "slate"
import { Editable, ReactEditor, Slate, withReact } from "slate-react"
import { withHistory } from "slate-history"

const initialValue = [
    {
        type: "paragraph",
        children: [
            { text: "hello " },
            { text: "code", code: true },
            { text: " world" },
        ],
    },
    {
        type: "paragraph",
        children: [{ text: "second line" }],
    },
]

const clone = value => JSON.parse(JSON.stringify(value))
const valueFor = text =>
    text.split("\n").map(line => ({ type: "paragraph", children: [{ text: line }] }))

const withDiscord = editor => {
    const { isInline } = editor
    editor.isInline = element =>
        ["mention", "link"].includes(element.type) || isInline(element)
    return editor
}

const renderElement = props => {
    switch (props.element.type) {
        case "mention":
            return (
                <span {...props.attributes} className="mention">
                    {props.children}
                </span>
            )
        case "code_block":
            return (
                <pre {...props.attributes}>
                    <code>{props.children}</code>
                </pre>
            )
        default:
            return <p {...props.attributes}>{props.children}</p>
    }
}

const renderLeaf = props => {
    let children = props.children
    if (props.leaf.code) children = <code>{children}</code>
    if (props.leaf.bold) children = <strong>{children}</strong>
    if (props.leaf.italic) children = <em>{children}</em>
    if (props.leaf.spoiler)
        children = <span className="spoiler">{children}</span>
    return <span {...props.attributes}>{children}</span>
}

function App() {
    const editor = useMemo(
        () => withDiscord(withHistory(withReact(createEditor()))),
        [],
    )

    // Slate ships history but no key bindings; a real app adds them. This is
    // the same chord the Vim layer sends for u/R.
    const onKeyDown = event => {
        if (!(event.ctrlKey || event.metaKey)) return
        const key = event.key.toLowerCase()
        if (key === "z" && !event.shiftKey) {
            event.preventDefault()
            editor.undo()
        } else if ((key === "z" && event.shiftKey) || key === "y") {
            event.preventDefault()
            editor.redo()
        }
    }

    useEffect(() => {
        window.editor = editor
        window.docJSON = () => JSON.stringify(editor.children)
        window.docText = () =>
            editor.children.map(node => Node.string(node)).join("\n")
        window.selectionJSON = () => JSON.stringify(editor.selection)
        const pointOffset = point => {
            if (!point) return 0
            let total = 0
            for (let index = 0; index < point.path[0]; index++)
                total += Node.string(editor.children[index]).length + 1
            const block = editor.children[point.path[0]]
            if (!block) return total
            let within = 0
            for (let index = 0; index < point.path[1]; index++)
                within += Node.string(block.children[index]).length
            return total + within + point.offset
        }
        window.caret = () => pointOffset(editor.selection?.focus)
        window.range = () => {
            const selection = editor.selection
            if (!selection) return { anchor: 0, focus: 0, text: "" }
            const anchor = pointOffset(selection.anchor)
            const focus = pointOffset(selection.focus)
            const text = window.docText()
            const value = text.slice(Math.min(anchor, focus), Math.max(anchor, focus))
            // Slate can normalize the model selection forward while the
            // native selection keeps the user's active end; `o` relies on
            // that direction.
            const dom = document.getSelection()
            if (dom?.anchorNode && dom.focusNode) {
                const probe = document.createRange()
                probe.setStart(dom.anchorNode, dom.anchorOffset)
                probe.collapse(true)
                if (probe.comparePoint(dom.focusNode, dom.focusOffset) < 0
                    && anchor < focus)
                    return { anchor: focus, focus: anchor, text: value }
            }
            return { anchor, focus, text: value }
        }
        window.kind = "rich"
        window.reset = (text = null) => {
            editor.children = text === null ? clone(initialValue) : valueFor(text)
            const point = { path: [0, 0], offset: 0 }
            editor.selection = { anchor: point, focus: point }
            if (editor.history) {
                editor.history.undos = []
                editor.history.redos = []
            }
            editor.onChange?.()
            return true
        }
        window.placeAt = (needle, offset = 0) => {
            for (const [node, path] of Node.texts(editor)) {
                const index = node.text.indexOf(needle)
                if (index < 0) continue
                const point = { path, offset: index + offset }
                Transforms.select(editor, { anchor: point, focus: point })
                ReactEditor.focus(editor)
                return true
            }
            return false
        }
        window.ready = true
    }, [editor])

    return (
        <Slate editor={editor} initialValue={initialValue}>
            <Editable
                id="slate-editor"
                className="slate-editor"
                renderElement={renderElement}
                renderLeaf={renderLeaf}
                onKeyDown={onKeyDown}
                spellCheck={false}
            />
        </Slate>
    )
}

createRoot(document.getElementById("editor")).render(<App />)
