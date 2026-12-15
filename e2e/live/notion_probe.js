// DOM probe for a real Notion page (and the Notion-shaped sandbox). It is
// injected by the live runner and implements the oracle the shared matrix
// expects: logical block text joined by newlines, DOM selection offsets, and
// caret placement. Notion's own model is not exposed to the page realm, so
// this reads the same block/leaf structure the extension's site policy uses.
(() => {
    if (window.__vimLive) return true

    const LEAF = '[data-content-editable-leaf="true"]'
    const EDITABLE = '[contenteditable="true"]'
    const BLOCK = "[data-block-id]"
    const ROOT_SELECTORS = [
        ".notion-page-content",
        "#notion-root",
        "[data-vimceratops-live-root]",
    ]
    const elementOf = node => {
        if (!node) return null
        return node.nodeType === Node.ELEMENT_NODE ? node : node.parentElement
    }

    /** Notion's page title is a contenteditable leaf above the page content.
     * Current Notion marks it `aria-roledescription="page title"` with a
     * `placeholder="New page"`; older builds used `Untitled`/page-title
     * classes. Never treat it as an editor block. */
    const TITLE_SELECTOR =
        '[aria-roledescription="page title"], [placeholder="New page"], ' +
        '[placeholder="Untitled"], .notion-page-title, .notion-page-title-text'
    function isTitleElement(element) {
        if (!element) return false
        try {
            if (element.matches?.(TITLE_SELECTOR)) return true
            return !!element.closest?.(TITLE_SELECTOR)
        } catch (_) {
            return false
        }
    }

    function activeLeaf() {
        const selection = document.getSelection()
        const selected = elementOf(selection?.focusNode) ||
            elementOf(selection?.anchorNode)
        const fromSelection = selected?.closest?.(LEAF) ||
            selected?.closest?.(EDITABLE)
        if (fromSelection && !isTitleElement(fromSelection))
            return fromSelection
        const active = document.activeElement
        if (!active) return null
        const leaf = active.closest?.(LEAF) || active.closest?.(EDITABLE) ||
            (active.isContentEditable ? active : null)
        return leaf && !isTitleElement(leaf) ? leaf : null
    }

    function rootElement() {
        const active = activeLeaf()
        for (const selector of ROOT_SELECTORS) {
            const scoped = active?.closest?.(selector)
            if (scoped) return scoped
        }
        for (const selector of ROOT_SELECTORS) {
            const found = document.querySelector(selector)
            if (found) return found
        }
        if (active) {
            let node = active.closest(BLOCK) || active
            let candidate = node
            while (node?.parentElement && node.parentElement !== document.body) {
                const parent = node.parentElement
                if (parent.querySelectorAll(BLOCK).length > 1) return parent
                candidate = parent
                node = parent
            }
            return candidate
        }
        const anyBlock = document.querySelector(BLOCK)
        return anyBlock?.parentElement || document.body
    }

    /** The block's own editable leaf, never a leaf belonging to a nested
     * child block. */
    function ownLeaf(block) {
        if (block.matches(LEAF)) return block
        for (const leaf of Array.from(block.querySelectorAll(LEAF))) {
            if (leaf.closest(BLOCK) === block) return leaf
        }
        for (const leaf of Array.from(block.querySelectorAll(EDITABLE))) {
            if (leaf.closest(BLOCK) === block) return leaf
        }
        if (block.matches(EDITABLE)) return block
        return null
    }

    function blocks() {
        const root = rootElement()
        const entries = []
        for (const block of Array.from(root.querySelectorAll(BLOCK))) {
            const leaf = ownLeaf(block)
            if (!leaf) continue
            if (isTitleElement(block) || isTitleElement(leaf)) continue
            entries.push({ block, leaf })
        }
        if (
            !entries.length && root.matches?.(EDITABLE) &&
            !isTitleElement(root)
        ) {
            entries.push({ block: root, leaf: root })
        }
        return entries
    }

    /** Notion renders emoji as <img class="notion-emoji" alt="😀"> atoms and
     * turns typed straight quotes into typographic curly quotes. The oracle
     * counts the emoji alt text at its real code-unit length and normalises
     * smart quotes back to the ASCII fixture text (both have the same UTF-16
     * length, so selection offsets stay valid). */
    const isEmojiAtom = node =>
        node?.nodeType === Node.ELEMENT_NODE &&
        !!node.matches?.('img.notion-emoji[alt], img[data-emoji][alt]')
    const isInlineCode = node =>
        node?.nodeType === Node.ELEMENT_NODE &&
        !!node.matches?.(".notion-inline-code-container")
    const atomText = node => node.getAttribute("alt") || ""
    const normalizeTypography = value => value
        .replace(/[\u201c\u201d]/g, '"')
        .replace(/[\u2018\u2019]/g, "'")
    function childrenTextLength(element, limit) {
        let total = 0
        const end = Math.min(limit, element.childNodes.length)
        for (let i = 0; i < end; i++)
            total += nodeTextLength(element.childNodes[i])
        return total
    }
    function nodeTextLength(node) {
        if (!node) return 0
        if (node.nodeType === Node.TEXT_NODE) return node.data.length
        if (node.nodeType !== Node.ELEMENT_NODE) return 0
        if (isEmojiAtom(node)) return atomText(node).length
        if (isInlineCode(node)) {
            return 2 + childrenTextLength(node, node.childNodes.length)
        }
        return childrenTextLength(node, node.childNodes.length)
    }
    function rawTextOfLeaf(leaf) {
        let value = ""
        const walk = node => {
            if (node.nodeType === Node.TEXT_NODE) {
                value += node.data
                return
            }
            if (node.nodeType !== Node.ELEMENT_NODE) return
            if (isEmojiAtom(node)) {
                value += atomText(node)
                return
            }
            if (isInlineCode(node)) value += "`"
            for (const child of node.childNodes) walk(child)
            if (isInlineCode(node)) value += "`"
        }
        walk(leaf)
        return value
    }
    const textOf = entry => normalizeTypography(rawTextOfLeaf(entry.leaf))
    const text = () => blocks().map(textOf).join("\n")

    function domPointOffsetInLeaf(leaf, node, offset) {
        if (!node) return null
        if (node === leaf) return childrenTextLength(leaf, offset)
        const walk = (current, base) => {
            if (current === node) {
                if (current.nodeType === Node.TEXT_NODE)
                    return base + Math.min(offset, current.data.length)
                if (current.nodeType === Node.ELEMENT_NODE) {
                    if (isEmojiAtom(current))
                        return base + Math.min(offset, atomText(current).length)
                    if (isInlineCode(current)) {
                        return base + 1 + childrenTextLength(current, offset)
                    }
                    return base + childrenTextLength(current, offset)
                }
                return base
            }
            if (current.nodeType === Node.TEXT_NODE) return null
            if (current.nodeType !== Node.ELEMENT_NODE) return null
            if (isEmojiAtom(current)) return null
            let cursor = base
            if (isInlineCode(current)) cursor += 1
            for (const child of current.childNodes) {
                const found = walk(child, cursor)
                if (found !== null) return found
                cursor += nodeTextLength(child)
            }
            return null
        }
        const found = walk(leaf, 0)
        if (found !== null) return found
        return null
    }

    function startOf(entries, index) {
        let base = 0
        for (let i = 0; i < index; i++) base += textOf(entries[i]).length + 1
        return base
    }

    function offsetOfPoint(node, offset, entries, root) {
        if (!node) return 0
        if (node === root) {
            if (!entries.length) return 0
            const index = Math.max(0, Math.min(offset, entries.length))
            if (index >= entries.length) return text().length
            return startOf(entries, index)
        }
        let index = entries.findIndex(entry =>
            entry.leaf === node || entry.leaf.contains(node))
        if (index < 0) index = entries.findIndex(entry => entry.block.contains(node))
        if (index < 0) return 0
        const entry = entries[index]
        let within = 0
        try {
            if (entry.leaf === node || entry.leaf.contains(node)) {
                const exact = domPointOffsetInLeaf(entry.leaf, node, offset)
                if (exact !== null) within = exact
                else {
                    const range = document.createRange()
                    range.selectNodeContents(entry.leaf)
                    range.setEnd(node, offset)
                    within = range.toString().length
                }
            } else {
                // A point on block-level chrome around the leaf: before the
                // leaf is its start, after it is its end.
                const position = node.compareDocumentPosition(entry.leaf)
                if (position & Node.DOCUMENT_POSITION_PRECEDING)
                    within = textOf(entry).length
            }
        } catch (_) {
            within = 0
        }
        const length = textOf(entry).length
        return startOf(entries, index) + Math.max(0, Math.min(within, length))
    }

    function offsets() {
        const selection = document.getSelection()
        const entries = blocks()
        const root = rootElement()
        if (!selection || !selection.anchorNode) return { anchor: 0, focus: 0 }
        return {
            anchor: offsetOfPoint(
                selection.anchorNode,
                selection.anchorOffset,
                entries,
                root,
            ),
            focus: offsetOfPoint(
                selection.focusNode,
                selection.focusOffset,
                entries,
                root,
            ),
        }
    }

    function pointInLeaf(leaf, offset) {
        const target = Math.max(0, offset)
        const locate = (parent, rawOffset) => {
            let remaining = rawOffset
            for (let index = 0; index < parent.childNodes.length; index++) {
                const child = parent.childNodes[index]
                if (child.nodeType === Node.TEXT_NODE) {
                    const length = child.data.length
                    if (remaining <= length) return [child, remaining]
                    remaining -= length
                    continue
                }
                if (child.nodeType !== Node.ELEMENT_NODE) continue
                if (isEmojiAtom(child)) {
                    const length = atomText(child).length
                    if (remaining <= length)
                        return [parent, remaining === 0 ? index : index + 1]
                    remaining -= length
                    continue
                }
                if (isInlineCode(child)) {
                    const innerLength = childrenTextLength(
                        child, child.childNodes.length)
                    const totalLength = innerLength + 2
                    if (remaining <= 0) return [parent, index]
                    if (remaining === totalLength)
                        return [parent, index + 1]
                    if (remaining < totalLength) {
                        const innerOffset = Math.max(0, remaining - 1)
                        if (!innerLength || innerOffset <= 0)
                            return [child, 0]
                        if (innerOffset >= innerLength) {
                            const inner = locate(child, innerLength)
                            if (inner) return inner
                        }
                        const inner = locate(child, innerOffset)
                        if (inner) return inner
                        return [child, 0]
                    }
                    remaining -= totalLength
                    continue
                }
                const length = nodeTextLength(child)
                if (length > 0 && remaining <= length) {
                    const inner = locate(child, remaining)
                    if (inner) return inner
                }
                remaining -= length
            }
            return null
        }
        const found = locate(leaf, target)
        if (found) return found
        const walker = document.createTreeWalker(leaf, NodeFilter.SHOW_TEXT)
        let last = null
        let node
        while ((node = walker.nextNode())) last = node
        if (last) return [last, last.data.length]
        return [leaf, 0]
    }

    function pointForOffset(offset, entries, root) {
        const value = entries.map(textOf).join("\n")
        let remaining = Math.max(0, Math.min(offset, value.length))
        if (!entries.length) return [root, 0]
        for (const entry of entries) {
            const line = textOf(entry)
            if (remaining <= line.length) {
                return pointInLeaf(entry.leaf, remaining)
            }
            remaining -= line.length + 1
        }
        const last = entries[entries.length - 1]
        return pointInLeaf(last.leaf, textOf(last).length)
    }

    function focusLeafOf(node) {
        const element = elementOf(node)
        const leaf = element?.closest?.(LEAF) || element?.closest?.(EDITABLE)
        try {
            if (leaf && !isTitleElement(leaf) &&
                typeof leaf.focus === "function") {
                leaf.focus({ preventScroll: true })
            }
        } catch (_) {
            // The page's root may already own focus; selection still works.
        }
    }

    function setSelection(anchor, head) {
        const entries = blocks()
        if (!entries.length) return false
        const root = rootElement()
        const [anchorNode, anchorOffset] = pointForOffset(anchor, entries, root)
        const [headNode, headOffset] = pointForOffset(head, entries, root)
        focusLeafOf(headNode)
        const selection = document.getSelection()
        if (!selection) return false
        try {
            selection.setBaseAndExtent(
                anchorNode,
                anchorOffset,
                headNode,
                headOffset,
            )
            return true
        } catch (_) {
            return false
        }
    }

    function docJSON() {
        const entries = blocks()
        const root = rootElement()
        return JSON.stringify(entries.map(entry => {
            let depth = 0
            let node = entry.block.parentElement
            while (node && node !== root) {
                if (node.matches?.(BLOCK)) depth++
                node = node.parentElement
            }
            return {
                id: entry.block.getAttribute("data-block-id") ?? "",
                text: textOf(entry),
                depth,
            }
        }))
    }

    window.__vimLive = {
        ready: true,
        docText: text,
        docJSON,
        selectionJSON: () => JSON.stringify(offsets()),
        caret: () => offsets().focus,
        range: () => {
            const { anchor, focus } = offsets()
            const value = text()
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
            const index = text().indexOf(needle)
            if (index < 0) return false
            return setSelection(index + offset, index + offset)
        },
        selectRange(needle) {
            const value = text()
            const index = value.indexOf(needle)
            if (index < 0) return false
            return setSelection(index, index + needle.length)
        },
        async mouseSelect(needle) {
            const value = text()
            const index = value.indexOf(needle)
            if (index < 0) return false
            const select = () => setSelection(index, index + needle.length)
            if (!select()) return false
            const entries = blocks()
            let entry = null
            let base = 0
            for (const candidate of entries) {
                const length = textOf(candidate).length
                if (index >= base && index <= base + length) {
                    entry = candidate
                    break
                }
                base += length + 1
            }
            const target = entry?.leaf ||
                elementOf(document.activeElement) || document.body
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
            // Let the page's own mouse handler settle. Notion reacts to the
            // synthetic events by collapsing or moving the caret; reassert
            // the range after that task so the visual command sees it.
            await new Promise(resolve => setTimeout(resolve, 30))
            return select()
        },
        selectAll() {
            const entries = blocks()
            if (!entries.length) return false
            const value = entries.map(textOf).join("\n")
            return setSelection(0, value.length)
        },
        /** Focus the first body block at offset 0. Used after clearing the
         * fixture so typing cannot land in the page title. */
        focusStart() {
            const entries = blocks()
            if (!entries.length) return false
            const root = rootElement()
            const [node, offset] = pointForOffset(0, entries, root)
            focusLeafOf(node)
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
        /** Focus one body block at an offset. Used by the reset harness to
         * collapse leftover empty blocks before seeding the fixture. */
        focusBlock(index, offset = 0) {
            const entries = blocks()
            if (index < 0 || index >= entries.length) return false
            const [node, at] = pointInLeaf(entries[index].leaf, offset)
            focusLeafOf(node)
            const selection = document.getSelection()
            if (!selection) return false
            try {
                selection.setBaseAndExtent(node, at, node, at)
                return true
            } catch (_) {
                return false
            }
        },
        /** Debug summary for the live runner's report/console. */
        debug() {
            return JSON.stringify({
                root: rootElement()?.className || rootElement()?.id || "body",
                blocks: blocks().length,
                offsets: offsets(),
            })
        },
    }
    return true
})()
