// Model probe for the public CodeMirror 6 playground (codemirror.net). The
// playground exposes its EditorView on `window.view`; the probe reads the
// document and selection from `view.state` so the live matrix oracle is the
// same model the extension's CM6 bridge drives.
(() => {
    if (window.__vimLive) return true

    const view = (() => {
        const candidate = window.view
        if (!candidate || !candidate.state || !candidate.contentDOM)
            return null
        const root = document.querySelector("#editor .cm-editor")
        if (root && !root.contains(candidate.contentDOM)) return null
        return candidate
    })()
    if (!view) {
        throw new Error(
            "CodeMirror 6 view was not found on window.view / #editor .cm-editor",
        )
    }

    const text = () => view.state.doc.toString()
    const offsets = () => {
        const selection = view.state.selection.main
        return { anchor: selection.anchor, focus: selection.head }
    }
    const focus = () => {
        try {
            view.focus()
        } catch (_) {
            // A detached view cannot take focus.
        }
    }
    const setSelection = (anchor, head = anchor) => {
        const length = view.state.doc.length
        const a = Math.max(0, Math.min(anchor, length))
        const h = Math.max(0, Math.min(head, length))
        view.dispatch({
            selection: { anchor: a, head: h },
            scrollIntoView: true,
        })
        focus()
        return true
    }
    const lineStart = index => {
        const lines = text().split("\n")
        if (index < 0 || index >= lines.length) return null
        let offset = 0
        for (let line = 0; line < index; line++)
            offset += lines[line].length + 1
        return offset
    }

    window.__vimLive = {
        ready: true,
        docText: text,
        docJSON: () => JSON.stringify(text().split("\n")),
        selectionJSON: () => JSON.stringify(offsets()),
        caret: () => view.state.selection.main.head,
        range: () => {
            const selection = view.state.selection.main
            return {
                anchor: selection.anchor,
                focus: selection.head,
                text: view.state.sliceDoc(selection.from, selection.to),
            }
        },
        placeAt(needle, offset = 0) {
            const index = text().indexOf(needle)
            if (index < 0) return false
            return setSelection(index + offset)
        },
        selectAll() {
            return setSelection(0, text().length)
        },
        selectRange(needle) {
            const index = text().indexOf(needle)
            if (index < 0) return false
            return setSelection(index, index + needle.length)
        },
        async mouseSelect(needle) {
            const index = text().indexOf(needle)
            if (index < 0) return false
            const select = () =>
                setSelection(index, index + needle.length)
            if (!select()) return false
            const target = view.contentDOM || view.dom
            target.dispatchEvent(new MouseEvent("mousedown", {
                bubbles: true,
                button: 0,
            }))
            if (!select()) return false
            target.dispatchEvent(new MouseEvent("mouseup", {
                bubbles: true,
                button: 0,
            }))
            if (!select()) return false
            await new Promise(resolve => setTimeout(resolve, 30))
            return select()
        },
        focusStart() {
            return setSelection(0)
        },
        blockCount: () => text().split("\n").length,
        focusBlock(index, offset = 0) {
            const start = lineStart(index)
            if (start === null) return false
            return setSelection(start + offset)
        },
        resetDocument(value) {
            view.dispatch({
                changes: {
                    from: 0,
                    to: view.state.doc.length,
                    insert: value,
                },
                selection: { anchor: 0, head: 0 },
                scrollIntoView: true,
            })
            focus()
            return true
        },
        debug() {
            return JSON.stringify({
                root: view.dom?.className || "cm-editor",
                blocks: text().split("\n").length,
                offsets: offsets(),
            })
        },
    }
    return true
})()
