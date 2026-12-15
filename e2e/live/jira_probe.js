// DOM probe for a real Jira Cloud ProseMirror editor (and the Jira-shaped
// sandbox). It is injected by the live runner and implements the oracle the
// shared matrix expects: logical block text joined by newlines, DOM selection
// offsets, and caret placement. Jira's editor model is not exposed to the
// page realm, so this reads the rendered ProseMirror DOM the same way the
// extension's block model does.
(() => {
    if (window.__vimLive) return true

    const ROOT_SELECTOR = '.ProseMirror[contenteditable="true"]'
    const BLOCK_SELECTOR = "p,h1,h2,h3,h4,h5,h6,div,li,pre,blockquote"
    const elementOf = node => {
        if (!node) return null
        return node.nodeType === Node.ELEMENT_NODE ? node : node.parentElement
    }

    const isVisible = element => {
        try {
            const rect = element.getBoundingClientRect()
            return rect.width > 0 && rect.height > 0
        } catch (_) {
            return false
        }
    }

    function activeRoot() {
        const selection = document.getSelection()
        const selected = elementOf(selection?.focusNode) ||
            elementOf(selection?.anchorNode)
        const fromSelection = selected?.closest?.(ROOT_SELECTOR)
        if (fromSelection) return fromSelection
        const active = document.activeElement
        const fromActive = active?.closest?.(ROOT_SELECTOR) ||
            (active?.matches?.(".ProseMirror") ? active : null)
        return fromActive || null
    }

    function rootElement() {
        const active = activeRoot()
        if (active) return active
        const roots = Array.from(document.querySelectorAll(ROOT_SELECTOR))
        return roots.find(isVisible) || roots[0] ||
            document.querySelector(".ProseMirror[contenteditable='true']") ||
            document.body
    }

    /** Non-editable chrome inside the editor (mentions, widgets, etc.) is
     * invisible to the extension's text model too. */
    function nonEditableHost(node) {
        const element = elementOf(node)
        const host = element?.closest?.("[contenteditable]")
        return host?.getAttribute("contenteditable") === "false" ? host : null
    }

    const INVISIBLE_TEXT = /^[\u200b\u2060]+$/
    const INVISIBLE_CHAR = /[\u200b\u2060]/g
    const cleanText = value => value.replace(INVISIBLE_CHAR, "")
    const visiblePrefix = (value, offset) =>
        cleanText(value.slice(0, Math.max(0, Math.min(offset, value.length))))
            .length

    /** ProseMirror renders Jira's code mark as <span class="code"> (older
     * shapes use <code>/<tt>). The backtick delimiters became the element,
     * so the oracle presents them as virtual backticks; this keeps the
     * shared "say `some words` end" fixture intact after Jira's own
     * input rule consumes the typed backticks. */
    function isInlineCode(element) {
        if (!element || element.nodeType !== Node.ELEMENT_NODE) return false
        const tag = element.nodeName
        const code = tag === "CODE" || tag === "TT" ||
            (tag === "SPAN" && element.classList.contains("code"))
        return code && !element.closest?.("pre")
    }

    /** ProseMirror appends a trailing <br> to keep empty/trailing lines
     * visible. The extension pops the final break of a block. */
    function lastSignificantLeaf(node) {
        if (!node) return null
        if (node.nodeType === Node.TEXT_NODE) {
            const data = node.data ?? node.textContent ?? ""
            return INVISIBLE_TEXT.test(data) ? null : node
        }
        if (node.nodeType !== Node.ELEMENT_NODE) return null
        if (nonEditableHost(node)) return null
        if (node.nodeName === "BR") return node
        for (let index = node.childNodes.length - 1; index >= 0; index--) {
            const found = lastSignificantLeaf(node.childNodes[index])
            if (found) return found
        }
        return null
    }

    function trailingBreak(block) {
        const last = lastSignificantLeaf(block)
        return last?.nodeName === "BR" ? last : null
    }

    function textLength(node, trailingBr) {
        if (!node) return 0
        if (node.nodeType === Node.TEXT_NODE) {
            const data = node.data ?? node.textContent ?? ""
            if (INVISIBLE_TEXT.test(data)) return 0
            return cleanText(data).length
        }
        if (node.nodeType !== Node.ELEMENT_NODE) return 0
        if (nonEditableHost(node)) return 0
        if (node.nodeName === "BR") return node === trailingBr ? 0 : 1
        let length = isInlineCode(node) ? 2 : 0
        for (const child of node.childNodes)
            length += textLength(child, trailingBr)
        return length
    }

    function rawTextOf(node, trailingBr) {
        if (!node) return ""
        if (node.nodeType === Node.TEXT_NODE) {
            const data = node.data ?? node.textContent ?? ""
            return INVISIBLE_TEXT.test(data) ? "" : cleanText(data)
        }
        if (node.nodeType !== Node.ELEMENT_NODE) return ""
        if (nonEditableHost(node)) return ""
        if (node.nodeName === "BR") return node === trailingBr ? "" : "\n"
        let value = isInlineCode(node) ? "`" : ""
        for (const child of node.childNodes)
            value += rawTextOf(child, trailingBr)
        if (isInlineCode(node)) value += "`"
        return value
    }

    /** Jira's input rules turn straight quotes into typographic curly ones.
     * Both have the same UTF-16 length, so selection offsets stay valid. */
    const normalizeTypography = value => value
        .replace(/[\u201c\u201d]/g, '"')
        .replace(/[\u2018\u2019]/g, "'")

    function textOf(block) {
        return normalizeTypography(rawTextOf(block, trailingBreak(block)))
    }

    /** The ProseMirror leaf blocks, matching the extension's editorBlocks:
     * the innermost block candidates that are not inside non-editable chrome. */
    function blocks() {
        const root = rootElement()
        if (!root || root === document.body) return []
        const candidates = Array.from(root.querySelectorAll(BLOCK_SELECTOR))
            .filter(block => !nonEditableHost(block))
        const leaves = candidates.filter(block =>
            !candidates.some(other => other !== block && block.contains(other)))
        return leaves.length ? leaves : [root]
    }

    function entries() {
        return blocks().map(block => ({ block, text: textOf(block) }))
    }

    function startOf(list, index) {
        let base = 0
        for (let i = 0; i < index; i++) base += list[i].text.length + 1
        return base
    }

    function locateOffset(current, targetNode, targetOffset, base, trailingBr) {
        if (!current) return null
        if (current === targetNode) {
            if (current.nodeType === Node.TEXT_NODE) {
                const data = current.data ?? current.textContent ?? ""
                if (INVISIBLE_TEXT.test(data)) return base
                return base + visiblePrefix(data, targetOffset)
            }
            if (current.nodeType === Node.ELEMENT_NODE) {
                if (nonEditableHost(current)) return base
                if (current.nodeName === "BR")
                    return base + (current === trailingBr
                        ? 0
                        : targetOffset > 0 ? 1 : 0)
                let cursor = base + (isInlineCode(current) ? 1 : 0)
                for (let index = 0; index < current.childNodes.length; index++) {
                    if (index === targetOffset) return cursor
                    cursor += textLength(
                        current.childNodes[index], trailingBr)
                }
                return cursor
            }
            return base
        }
        if (current.nodeType === Node.TEXT_NODE) return null
        if (current.nodeType !== Node.ELEMENT_NODE) return null
        if (nonEditableHost(current)) return null
        let cursor = base + (isInlineCode(current) ? 1 : 0)
        for (const child of current.childNodes) {
            const found = locateOffset(
                child, targetNode, targetOffset, cursor, trailingBr)
            if (found !== null) return found
            cursor += textLength(child, trailingBr)
        }
        return null
    }

    function offsetInBlock(block, node, offset) {
        const trailingBr = trailingBreak(block)
        const found = locateOffset(block, node, offset, 0, trailingBr)
        if (found === null) return null
        return Math.max(0, Math.min(found, textOf(block).length))
    }

    function offsetOfPoint(node, offset, list, root) {
        if (!node) return 0
        const index = list.findIndex(entry =>
            entry.block === node || entry.block.contains(node))
        if (index >= 0) {
            const entry = list[index]
            let within = offsetInBlock(entry.block, node, offset)
            if (within === null) {
                try {
                    const range = document.createRange()
                    range.selectNodeContents(entry.block)
                    range.setEnd(node, offset)
                    within = cleanText(range.toString()).length
                } catch (_) {
                    within = 0
                }
            }
            return startOf(list, index) +
                Math.max(0, Math.min(within, entry.text.length))
        }
        // A point on the editing root between blocks: the next block starts
        // there, or the previous block's end when it is past the last child.
        if (node === root || node.contains?.(root)) {
            if (!list.length) return 0
            const child = node === root ? root.childNodes[offset] : null
            const previous = node === root
                ? root.childNodes[offset - 1]
                : null
            const following = list.findIndex(entry =>
                entry.block === child || child?.contains?.(entry.block))
            if (following >= 0) return startOf(list, following)
            for (let i = list.length - 1; i >= 0; i--) {
                const block = list[i].block
                if (block === previous || previous?.contains?.(block))
                    return startOf(list, i) + list[i].text.length
            }
            return offset >= node.childNodes.length
                ? startOf(list, list.length - 1) +
                    list[list.length - 1].text.length
                : 0
        }
        return 0
    }

    function offsets() {
        const selection = document.getSelection()
        const list = entries()
        const root = rootElement()
        if (!selection || !selection.anchorNode) return { anchor: 0, focus: 0 }
        return {
            anchor: offsetOfPoint(
                selection.anchorNode,
                selection.anchorOffset,
                list,
                root,
            ),
            focus: offsetOfPoint(
                selection.focusNode,
                selection.focusOffset,
                list,
                root,
            ),
        }
    }

    function rawOffsetForVisible(data, visible) {
        if (visible <= 0) return 0
        let seen = 0
        for (let index = 0; index < data.length; index++) {
            if (data[index] === "\u200b" || data[index] === "\u2060") continue
            if (seen >= visible) return index
            seen++
        }
        return data.length
    }

    function locatePoint(parent, remaining, trailingBr, depth = 0) {
        if (depth > 200) return [parent, 0]
        let cursor = remaining
        let visibleChildren = 0
        for (let index = 0; index < parent.childNodes.length; index++) {
            const child = parent.childNodes[index]
            if (child.nodeType === Node.TEXT_NODE) {
                const data = child.data ?? child.textContent ?? ""
                const length = INVISIBLE_TEXT.test(data) ? 0 : cleanText(data).length
                if (length === 0) continue
                visibleChildren++
                if (cursor <= length)
                    return [child, rawOffsetForVisible(data, cursor)]
                cursor -= length
                continue
            }
            if (child.nodeType !== Node.ELEMENT_NODE) continue
            if (nonEditableHost(child)) continue
            if (child.nodeName === "BR") {
                if (child === trailingBr) continue
                visibleChildren++
                if (cursor <= 0) return [parent, index]
                if (cursor <= 1) return [parent, index + 1]
                cursor -= 1
                continue
            }
            if (isInlineCode(child)) {
                const inner = textLength(child, trailingBr) - 2
                const total = inner + 2
                visibleChildren++
                if (cursor <= 0) return [parent, index]
                if (cursor <= total) {
                    const innerOffset = cursor - 1
                    if (innerOffset <= 0) return [child, 0]
                    return locatePoint(child, innerOffset, trailingBr, depth + 1)
                }
                cursor -= total
                continue
            }
            const length = textLength(child, trailingBr)
            if (length === 0) continue
            visibleChildren++
            if (cursor <= length) {
                if (cursor === 0) return [child, 0]
                return locatePoint(child, cursor, trailingBr, depth + 1)
            }
            cursor -= length
        }
        if (!visibleChildren) return [parent, 0]
        return [parent, parent.childNodes.length]
    }

    function pointInBlock(block, offset) {
        const target = Math.max(0, Math.min(offset, textOf(block).length))
        return locatePoint(block, target, trailingBreak(block))
    }

    function pointForOffset(offset, list, root) {
        if (!list.length) return [root, 0]
        let remaining = Math.max(0, offset)
        for (const entry of list) {
            if (remaining <= entry.text.length)
                return pointInBlock(entry.block, remaining)
            remaining -= entry.text.length + 1
        }
        const last = list[list.length - 1]
        return pointInBlock(last.block, last.text.length)
    }

    function focusRoot(node) {
        const element = elementOf(node)
        const root = element?.closest?.(ROOT_SELECTOR) ||
            element?.closest?.(".ProseMirror") ||
            rootElement()
        try {
            if (root && typeof root.focus === "function")
                root.focus({ preventScroll: true })
        } catch (_) {
            // The page may already own focus; the selection still applies.
        }
    }

    function placeSelection(anchor, head) {
        const list = entries()
        if (!list.length) return false
        const root = rootElement()
        const [anchorNode, anchorOffset] = pointForOffset(anchor, list, root)
        const [headNode, headOffset] = pointForOffset(head, list, root)
        focusRoot(headNode)
        const selection = document.getSelection()
        if (!selection) return false
        try {
            selection.setBaseAndExtent(
                anchorNode,
                anchorOffset,
                headNode,
                headOffset,
            )
            try {
                document.dispatchEvent(new Event("selectionchange"))
            } catch (_) {
                // The native selectionchange task still follows.
            }
            return true
        } catch (_) {
            return false
        }
    }

    function docJSON() {
        const list = entries()
        const root = rootElement()
        return JSON.stringify(list.map(entry => {
            let depth = 0
            let node = entry.block.parentElement
            while (node && node !== root) {
                if (node.tagName === "LI") depth++
                node = node.parentElement
            }
            return {
                id: entry.block.getAttribute?.("data-node-type") ||
                    entry.block.tagName.toLowerCase(),
                text: entry.text,
                depth,
            }
        }))
    }

    window.__vimLive = {
        ready: true,
        docText: () => entries().map(entry => entry.text).join("\n"),
        docJSON,
        selectionJSON: () => JSON.stringify(offsets()),
        caret: () => offsets().focus,
        range: () => {
            const { anchor, focus } = offsets()
            const value = entries().map(entry => entry.text).join("\n")
            return {
                anchor,
                focus,
                text: value.slice(
                    Math.min(anchor, focus),
                    Math.max(anchor, focus),
                ),
            }
        },
        placeAt(needle, offset = 0) {
            const value = entries().map(entry => entry.text).join("\n")
            const index = value.indexOf(needle)
            if (index < 0) return false
            return placeSelection(index + offset, index + offset)
        },
        selectRange(needle) {
            const value = entries().map(entry => entry.text).join("\n")
            const index = value.indexOf(needle)
            if (index < 0) return false
            return placeSelection(index, index + needle.length)
        },
        async mouseSelect(needle) {
            const value = entries().map(entry => entry.text).join("\n")
            const index = value.indexOf(needle)
            if (index < 0) return false
            const select = () => placeSelection(
                index, index + needle.length)
            if (!select()) return false
            const list = entries()
            let entry = null
            let base = 0
            for (const candidate of list) {
                if (index >= base && index <= base + candidate.text.length) {
                    entry = candidate
                    break
                }
                base += candidate.text.length + 1
            }
            const target = entry?.block ||
                elementOf(document.activeElement) || document.body
            let clientX = 0
            let clientY = 0
            try {
                const selection = document.getSelection()
                const rect = selection?.rangeCount
                    ? selection.getRangeAt(0).getBoundingClientRect()
                    : null
                if (rect && (rect.width || rect.height || rect.top || rect.left)) {
                    clientX = rect.left + Math.min(10, rect.width / 2)
                    clientY = rect.top + rect.height / 2
                }
            } catch (_) {
                // Synthetic mouse events still reach the extension.
            }
            const dispatch = type => target.dispatchEvent(new MouseEvent(type, {
                bubbles: true,
                cancelable: true,
                view: window,
                button: 0,
                buttons: type === "mousedown" ? 1 : 0,
                clientX,
                clientY,
            }))
            dispatch("mousedown")
            if (!select()) return false
            dispatch("mouseup")
            if (!select()) return false
            // ProseMirror handles mouse events through its own view and can
            // sync the selection on the next frame; reassert the range after
            // that task so the visual command sees it.
            await new Promise(resolve => setTimeout(resolve, 30))
            return select()
        },
        selectAll() {
            const list = entries()
            if (!list.length) return false
            const value = list.map(entry => entry.text).join("\n")
            return placeSelection(0, value.length)
        },
        /** Focus the first block at offset 0. */
        focusStart() {
            const list = entries()
            if (!list.length) return false
            const root = rootElement()
            const [node, offset] = pointForOffset(0, list, root)
            focusRoot(node)
            const selection = document.getSelection()
            if (!selection) return false
            try {
                selection.setBaseAndExtent(node, offset, node, offset)
                return true
            } catch (_) {
                return false
            }
        },
        blockCount: () => blocks().length,
        /** Focus one block at an offset. Used by the reset harness to
         * collapse leftover empty blocks before seeding the fixture. */
        focusBlock(index, offset = 0) {
            const list = entries()
            if (index < 0 || index >= list.length) return false
            const [node, at] = pointInBlock(list[index].block, offset)
            focusRoot(node)
            const selection = document.getSelection()
            if (!selection) return false
            try {
                selection.setBaseAndExtent(node, at, node, at)
                return true
            } catch (_) {
                return false
            }
        },
        debug() {
            return JSON.stringify({
                root: rootElement()?.className ||
                    rootElement()?.id || "body",
                rootTag: rootElement()?.tagName?.toLowerCase() || null,
                blocks: blocks().length,
                offsets: offsets(),
            })
        },
    }
    return true
})()
