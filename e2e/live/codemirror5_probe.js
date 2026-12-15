// Model probe for the public CodeMirror 5 playground (codemirror.net/5/).
// CM5 exposes the real editor on the `.CodeMirror` wrapper as
// `wrapper.CodeMirror`; the hidden textarea is only its input mirror. The
// probe drives that instance, the same discovery channel the extension's CM5
// bridge uses.
(() => {
    if (window.__vimLive) return true

    const wrapper = document.querySelector(".CodeMirror")
    const cm = wrapper && wrapper.CodeMirror
    if (!wrapper || !cm || typeof cm.getValue !== "function") {
        throw new Error(
            "CodeMirror 5 instance was not found on the .CodeMirror wrapper",
        )
    }

    const text = () => cm.getValue()
    const offsets = () => ({
        anchor: cm.indexFromPos(cm.getCursor("anchor")),
        focus: cm.indexFromPos(cm.getCursor("head")),
    })
    const focus = () => {
        try {
            cm.focus()
        } catch (_) {
            // A detached instance cannot take focus.
        }
    }
    const setSelection = (anchor, head = anchor) => {
        const length = text().length
        const a = Math.max(0, Math.min(anchor, length))
        const h = Math.max(0, Math.min(head, length))
        cm.setSelection(cm.posFromIndex(a), cm.posFromIndex(h))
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
    const inputTarget = () => {
        try {
            if (typeof cm.getInputField === "function") {
                const input = cm.getInputField()
                if (input) return input
            }
        } catch (_) {
            // Fall back to the active element / wrapper.
        }
        return document.activeElement || wrapper
    }

    window.__vimLive = {
        ready: true,
        docText: text,
        docJSON: () => JSON.stringify(text().split("\n")),
        selectionJSON: () => JSON.stringify(offsets()),
        caret: () => cm.indexFromPos(cm.getCursor("head")),
        range: () => {
            const anchor = cm.indexFromPos(cm.getCursor("anchor"))
            const head = cm.indexFromPos(cm.getCursor("head"))
            return {
                anchor,
                focus: head,
                text: cm.getSelection(),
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
            const target = inputTarget()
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
            cm.setValue(value)
            if (typeof cm.clearHistory === "function") cm.clearHistory()
            setSelection(0)
            return true
        },
        debug() {
            return JSON.stringify({
                root: wrapper.className || "CodeMirror",
                blocks: text().split("\n").length,
                offsets: offsets(),
            })
        },
    }
    return true
})()
