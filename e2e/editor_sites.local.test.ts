import { Key } from "selenium-webdriver"
import { EditorSession } from "./editor_session"
import { EditorPages } from "./editor_fixture"

jest.setTimeout(45000)

// Hostile fixtures for the two site seams. The Docs-like mirror rejects
// synthetic keys without the legacy keyCode/which fields, the page-realm
// view and composed events, so the old dispatcher would fail here. The
// Notion-like block page only crosses blocks for events with the full
// shape and resolves its current unit from the selection.

const mirrorPage = `<!doctype html><body>
<div contenteditable="true" id="mirror" role="textbox"><p><span>alpha beta</span></p></div>
<script>
(() => {
    const mirror = document.getElementById("mirror")
    window.rejected = []
    window.accepted = []
    window.inserted = null
    window.enterShift = null
    const codes = {
        Backspace: 8, Enter: 13, Home: 36, End: 35,
        ArrowLeft: 37, ArrowUp: 38, ArrowRight: 39, ArrowDown: 40,
        Delete: 46,
    }
    document.addEventListener("keydown", event => {
        if (!(event.key in codes)) return
        const shaped = event.keyCode === codes[event.key] &&
            event.which === codes[event.key] &&
            event.view === window && event.composed
        if (!shaped) {
            window.rejected.push({
                key: event.key,
                keyCode: event.keyCode,
                which: event.which,
                view: event.view === window,
                composed: event.composed,
            })
            return
        }
        window.accepted.push(event.key)
        if (event.key === "Enter") window.enterShift = event.shiftKey
        const selection = getSelection()
        if (event.key === "Backspace") {
            if (!selection.isCollapsed) selection.deleteFromDocument()
            else if (selection.focusNode?.nodeType === 3 && selection.focusOffset > 0) {
                const text = selection.focusNode
                text.deleteData(selection.focusOffset - 1, 1)
                selection.setBaseAndExtent(text, selection.focusOffset - 1,
                    text, selection.focusOffset - 1)
            }
            event.preventDefault()
        } else if (event.key === "Delete") {
            if (!selection.isCollapsed) selection.deleteFromDocument()
            else if (selection.focusNode?.nodeType === 3 &&
                     selection.focusOffset < selection.focusNode.length) {
                selection.focusNode.deleteData(selection.focusOffset, 1)
            }
            event.preventDefault()
        } else if (event.key === "Home" || event.key === "End") {
            const node = selection.focusNode
            if (node?.nodeType === 3) {
                const offset = event.key === "Home" ? 0 : node.length
                selection.setBaseAndExtent(node, offset, node, offset)
                event.preventDefault()
            }
        } else if (event.key === "Enter") {
            if (!selection.isCollapsed) selection.deleteFromDocument()
            const node = getSelection().focusNode
            const offset = getSelection().focusOffset
            if (node?.nodeType === 3) {
                node.insertData(offset, "\\n")
                getSelection().setBaseAndExtent(node, offset + 1, node, offset + 1)
                event.preventDefault()
            }
        } else if (event.key === "ArrowUp") {
            const node = selection.focusNode
            if (node?.nodeType === 3) {
                const before = node.data.slice(0, selection.focusOffset)
                const previous = before.lastIndexOf("\\n")
                if (previous >= 0) {
                    selection.setBaseAndExtent(node, previous, node, previous)
                    event.preventDefault()
                }
            }
        }
    })
    mirror.addEventListener("beforeinput", event => {
        if (event.inputType !== "insertReplacementText") return
        const text = event.dataTransfer?.getData("text/plain")
        if (text === undefined || text === null) return
        window.inserted = text
        const selection = getSelection()
        if (selection.isCollapsed) {
            const node = selection.focusNode
            const offset = selection.focusOffset
            if (node?.nodeType === 3) node.insertData(offset, text)
            else node.insertBefore(document.createTextNode(text), node.childNodes[offset] || null)
        } else {
            selection.deleteFromDocument()
        }
        event.preventDefault()
    })
    window.ready = true
})()
</script>
</body>`

const blocksPage = `<!doctype html><body>
<div id="blocks">
<div data-block-id="a" class="notion-selectable"><div contenteditable="true" data-content-editable-leaf="true">one</div></div>
<div data-block-id="b" class="notion-selectable"><div contenteditable="true" data-content-editable-leaf="true">two two</div></div>
<div data-block-id="c" class="notion-selectable"><div contenteditable="true" data-content-editable-leaf="true">three</div></div>
</div>
<script>
(() => {
    const leaf = block => block?.querySelector('[data-content-editable-leaf="true"]')
    const blockOf = node => (node?.nodeType === 3 ? node.parentElement : node)
        ?.closest?.("[data-block-id]")
    const blocks = () => [...document.querySelectorAll("[data-block-id]")]
        .filter(block => leaf(block))
    const textNode = block => {
        const walker = document.createTreeWalker(leaf(block), NodeFilter.SHOW_TEXT)
        return walker.nextNode()
    }
    const place = (block, offset) => {
        const node = textNode(block)
        const selection = getSelection()
        selection.setBaseAndExtent(node, offset, node, offset)
    }
    const caretBlock = () => blockOf(getSelection().focusNode)
    window.rejected = []
    window.accepted = []
    document.addEventListener("keydown", event => {
        if (event.ctrlKey && event.key.toLowerCase() === "z") {
            window.accepted.push(event.shiftKey ? "redo" : "undo")
            event.preventDefault()
            return
        }
        if (!["ArrowDown", "ArrowUp", "Backspace", "Enter"].includes(event.key)) return
        const expected = { ArrowDown: 40, ArrowUp: 38, Backspace: 8, Enter: 13 }[event.key]
        if (event.keyCode !== expected || event.which !== expected ||
            event.view !== window || !event.composed) {
            window.rejected.push({
                key: event.key,
                keyCode: event.keyCode,
                which: event.which,
                view: event.view === window,
                composed: event.composed,
            })
            return
        }
        window.accepted.push(event.key)
        const current = caretBlock()
        const list = blocks()
        if (event.key === "ArrowDown" || event.key === "ArrowUp") {
            const index = list.indexOf(current) + (event.key === "ArrowDown" ? 1 : -1)
            const next = list[index]
            if (!next) return
            const offset = Math.min(getSelection().focusOffset, textNode(next).length)
            leaf(next).focus()
            place(next, offset)
            event.preventDefault()
        } else if (event.key === "Backspace") {
            if (!current) return
            const selection = getSelection()
            const node = textNode(current)
            const atStart = selection.isCollapsed &&
                ((node && selection.focusNode === node &&
                  selection.focusOffset === 0) ||
                 (selection.focusNode === leaf(current) &&
                  selection.focusOffset === 0))
            if (!atStart) return
            if (!leaf(current).textContent) {
                current.remove()
                event.preventDefault()
            } else {
                const index = list.indexOf(current)
                const previous = list[index - 1]
                if (!previous) return
                leaf(previous).textContent += leaf(current).textContent
                current.remove()
                event.preventDefault()
            }
        }
    })
    window.place = (id, offset) => {
        const block = blocks().find(candidate => candidate.dataset.blockId === id)
        if (!block) return false
        leaf(block).focus()
        place(block, Math.min(offset, textNode(block).length))
        return true
    }
    window.blockTexts = () => blocks().map(block => leaf(block).textContent)
    window.caretBlockId = () => caretBlock()?.dataset.blockId ?? null
    window.ready = true
})()
</script>
</body>`

/** A Notion-shaped soft-break page. Real Notion stores a soft line break as
 * a literal "\n" plus a zero-width sentinel in one text node (not a <br>),
 * and commits synthetic keydown edits on a later task. Enter at the caret
 * splits the block, above when the caret is at its visible start. */
function notionSoftPage(leafContent: string): string {
    return `<!doctype html><body>
        <div id="blocks">
        <div data-block-id="a" class="notion-selectable">
            <div contenteditable="true" data-content-editable-leaf="true" id="leaf">${leafContent}</div>
        </div>
        </div>
        <script>
        (() => {
            const leafOf = block => block.querySelector('[data-content-editable-leaf="true"]')
            const blocks = () => [...document.querySelectorAll("[data-block-id]")]
            const setCaret = (node, offset) => {
                const range = document.createRange()
                range.setStart(node, offset)
                range.collapse(true)
                const selection = getSelection()
                selection.removeAllRanges()
                selection.addRange(range)
            }
            const caretLeaf = () => {
                const selection = getSelection()
                const node = selection.focusNode
                const element = node?.nodeType === 3 ? node.parentElement : node
                return element?.closest?.('[data-content-editable-leaf="true"]')
            }
            const textNodeOf = leaf => {
                const selection = getSelection()
                const node = selection.focusNode
                if (node?.nodeType === 3 && leaf.contains(node)) return node
                const created = document.createTextNode("")
                leaf.textContent = ""
                leaf.append(created)
                return created
            }
            let blockCount = 0
            const createBlock = () => {
                const block = document.createElement("div")
                block.dataset.blockId = blockCount++ ? "b" + blockCount : "b"
                block.className = "notion-selectable"
                const leaf = document.createElement("div")
                leaf.contentEditable = "true"
                leaf.dataset.contentEditableLeaf = "true"
                block.append(leaf)
                return { block, leaf }
            }
            window.blockTexts = () => blocks().map(block =>
                leafOf(block).textContent.replace(/[\\u200b\\u2060]/g, ""))
            window.caretBlockId = () => {
                const selection = getSelection()
                const element = selection.focusNode?.nodeType === 3
                    ? selection.focusNode.parentElement
                    : selection.focusNode
                return element?.closest?.("[data-block-id]")?.dataset.blockId ?? null
            }
            const insertSoftBreak = () => {
                const selection = getSelection()
                const leaf = caretLeaf()
                if (!leaf) return
                const node = textNodeOf(leaf)
                const offset = selection.focusNode === node
                    ? Math.min(selection.focusOffset, node.length)
                    : node.length
                node.insertData(offset, "\\n\\u200b")
                setCaret(node, offset + 1)
                window.shiftCount = (window.shiftCount || 0) + 1
            }
            const splitAtCaret = () => {
                const selection = getSelection()
                const leaf = caretLeaf()
                if (!leaf) return
                const node = selection.focusNode
                const offset = selection.focusOffset
                const block = leaf.closest("[data-block-id]")
                const created = createBlock()
                if (node?.nodeType === 3 && leaf.contains(node)) {
                    const before = node.data.slice(0, offset)
                    const after = node.data.slice(offset)
                    const atStart = !before.replace(/[\\u200b\\u2060]/g, "")
                    if (atStart) {
                        block.before(created.block)
                    } else {
                        block.after(created.block)
                        node.data = before
                        created.leaf.textContent = after
                    }
                } else {
                    // An element-level caret in an empty block opens above.
                    block.before(created.block)
                }
                created.leaf.focus()
                setCaret(created.leaf, 0)
                window.enterCount = (window.enterCount || 0) + 1
            }
            document.addEventListener("keydown", event => {
                if (event.key === "Backspace") {
                    event.preventDefault()
                    getSelection().deleteFromDocument()
                    return
                }
                if (event.key !== "Enter") return
                event.preventDefault()
                setTimeout(event.shiftKey ? insertSoftBreak : splitAtCaret, 20)
            })
            window.ready = true
        })()
        </script>
        </body>`
}

const pages = new EditorPages({
    "/docs": `<!doctype html><body>
        <iframe id="eventtarget" class="docs-texteventtarget-iframe"
                src="/mirror" style="position:absolute;left:-10000px;top:0;width:2px;height:2px"></iframe>
        </body>`,
    "/mirror": mirrorPage,
    "/docs-lines": `<!doctype html><body>
        <iframe id="eventtarget" class="docs-texteventtarget-iframe"
                src="/mirror-lines" style="position:absolute;left:-10000px;top:0;width:2px;height:2px"></iframe>
        </body>`,
    "/mirror-lines": `<!doctype html><body>
        <div contenteditable="true" id="mirror" role="textbox">alpha beta<br>second line</div>
        <script>window.ready = true</script>
        </body>`,
    "/blocks": blocksPage,
    "/notion-soft": notionSoftPage("one"),
    "/notion-soft-empty": notionSoftPage(""),
    "/async-history": `<!doctype html><body>
        <div data-block-id="a" class="notion-selectable">
            <div contenteditable="true" data-content-editable-leaf="true"
                 id="leaf">world</div>
        </div>
        <script>
        (() => {
            const leaf = document.getElementById("leaf")
            window.accepted = []
            window.restores = 0
            window.place = (start, end = start) => {
                leaf.focus()
                const node = leaf.firstChild
                getSelection().setBaseAndExtent(node, start, node, end)
                return true
            }
            window.text = () => leaf.textContent
            document.addEventListener("keydown", event => {
                if (!event.ctrlKey || event.key.toLowerCase() !== "z") return
                window.accepted.push(event.shiftKey ? "redo" : "undo")
                event.preventDefault()
                // Notion applies its history on a later task and restores
                // the selection that existed just before the edit.
                setTimeout(() => {
                    leaf.textContent = "hello world"
                    window.restores++
                    const node = leaf.firstChild
                    getSelection().setBaseAndExtent(node, 0, node, 5)
                }, 30)
            })
            window.ready = true
        })()
        </script>
        </body>`,
    "/wrapped": `<!doctype html><body>
        <div data-block-id="w" class="notion-selectable">
            <div contenteditable="true" data-content-editable-leaf="true"
                 style="width:90px;white-space:pre-wrap;line-height:20px">one two three four five six seven eight nine ten</div>
        </div>
        <script>
        window.accepted = []
        window.ready = true
        window.caretTop = () => {
            const selection = getSelection()
            const range = document.createRange()
            range.setStart(selection.focusNode, selection.focusOffset)
            range.collapse(true)
            return range.getBoundingClientRect().top
        }
        document.addEventListener("keydown", event => {
            if (event.key === "ArrowUp" || event.key === "ArrowDown")
                window.accepted.push(event.key)
        })
        </script>
        </body>`,
})

let session: EditorSession

beforeAll(async () => {
    await pages.listen()
    session = await EditorSession.start()
})
afterAll(async () => {
    await session.stop()
    await pages.close()
})
afterEach(() => session.reset())

async function docsState() {
    return session.execute<{
        text: string
        rejected: unknown[]
        accepted: string[]
        inserted: string | null
        caret: number
        enterShift: boolean | null
    }>(`
        const frame = document.getElementById("eventtarget")
        const doc = frame.contentDocument
        const selection = doc.getSelection()
        return {
            text: doc.getElementById("mirror").textContent,
            rejected: doc.defaultView.rejected,
            accepted: doc.defaultView.accepted,
            inserted: doc.defaultView.inserted,
            caret: selection.focusOffset,
            enterShift: doc.defaultView.enterShift,
        }
    `)
}

async function openDocs(offset = 0, path = "/docs") {
    await session.driver.get(pages.url(path))
    await session.waitForReady()
    await session.waitFor("the Docs mirror", async () =>
        session.execute<boolean>(`
            const frame = document.getElementById("eventtarget")
            return Boolean(frame.contentDocument?.getElementById("mirror"))
                && frame.contentDocument.defaultView.ready
        `),
    )
    await session.execute(`
        const doc = document.getElementById("eventtarget").contentDocument
        const mirror = doc.getElementById("mirror")
        const text = mirror.querySelector("span")?.firstChild ?? mirror.firstChild
        mirror.focus()
        doc.getSelection().setBaseAndExtent(text, ${offset}, text, ${offset})
        return true
    `)
    await session.press(Key.F8)
    await session.waitForMode("input")
}

async function softNotionSettings(): Promise<void> {
    await session.settings({
        sites: [{
            pattern: "127.0.0.1",
            enabled: true,
            openLineNewline: "soft",
        }],
    })
}

async function openBlocks(id = "a", offset = 1) {
    await session.driver.get(pages.url("/blocks"))
    await session.waitForReady()
    await session.waitFor("the block page", async () =>
        session.execute<boolean>("return Boolean(window.ready)"),
    )
    expect(await session.execute<boolean>(
        `return window.place(${JSON.stringify(id)}, ${offset})`,
    )).toBe(true)
    await session.press(Key.F8)
    await session.waitForMode("input")
}

test("Docs-like deletes require the patched, focused key shape", async () => {
    await session.config({
        x: "vim.delete_under_caret",
        D: "vim.delete_to_line_end",
    })
    await openDocs(0)
    await session.press("x")
    await session.waitFor("x to delete through the mirror", async () =>
        (await docsState()).text === "lpha beta")
    const afterX = await docsState()
    expect(afterX.rejected).toEqual([])
    expect(afterX.accepted).toContain("Backspace")

    await session.press("D")
    await session.waitFor("D to empty the line", async () =>
        (await docsState()).text === "")
    const afterD = await docsState()
    expect(afterD.rejected).toEqual([])
    expect(afterD.accepted.filter(key => key === "Backspace").length)
        .toBeGreaterThan(1)
})

test("Docs-like r deletes through the page before inserting", async () => {
    await session.config({ r: "vim.replace" })
    await openDocs(0)
    await session.pressWithPause(["r", "Z"])
    await session.waitFor("r to replace the character", async () =>
        (await docsState()).text === "Zlpha beta")
    expect((await docsState()).rejected).toEqual([])
})

test("Docs-like O uses the page's own Home and Shift+Enter", async () => {
    await session.config({ O: "vim.open_above" })
    await openDocs(3)
    await session.press("O")
    await session.waitFor("O to open a line above", async () =>
        (await docsState()).text === "\nalpha beta")
    const state = await docsState()
    expect(state.rejected).toEqual([])
    expect(state.accepted).toEqual(expect.arrayContaining(["Home", "Enter", "ArrowUp"]))
    expect(state.enterShift).toBe(true)
    expect(state.caret).toBe(0)
})

test("Docs-like inserts use beforeinput with a real DataTransfer", async () => {
    await session.config({
        y: "vim.yank_to_line_end",
        p: "vim.put_after",
    })
    await openDocs(0)
    await session.press("y")
    await session.press("p")
    await session.waitFor("the beforeinput insert", async () =>
        (await docsState()).inserted === "alpha beta")
    expect((await docsState()).rejected).toEqual([])
})

test("Docs-like V selects whole lines as text offsets", async () => {
    await session.config({
        V: "vim.visual_line_start",
        j: "vim.visual_line_next",
    })
    const selectionState = () => session.execute<{
        text: string
        startType: number
        endType: number
        inside: boolean
    }>(`
        const doc = document.getElementById("eventtarget").contentDocument
        const mirror = doc.getElementById("mirror")
        const selection = doc.getSelection()
        const range = selection.getRangeAt(0)
        return {
            text: selection.toString(),
            startType: range.startContainer.nodeType,
            endType: range.endContainer.nodeType,
            inside: mirror.contains(range.startContainer)
                && mirror.contains(range.endContainer),
        }
    `)

    await openDocs(3)
    await session.press("V")
    await session.waitForMode("visualline")
    const first = await selectionState()
    expect(first.text).toBe("alpha beta")
    expect(first.startType).toBe(3)
    expect(first.endType).toBe(3)
    expect(first.inside).toBe(true)

    await openDocs(3, "/docs-lines")
    await session.press("V")
    await session.waitForMode("visualline")
    await session.press("j")
    await session.waitFor("j to extend the line over the break", async () =>
        (await selectionState()).text.includes("second line"))
    const extended = await selectionState()
    expect(extended.startType).toBe(3)
    expect(extended.endType).toBe(3)
    expect(extended.inside).toBe(true)
})

test("Notion-like boundary motions use selection-targeted keys", async () => {
    await session.config({
        j: "vim.next_line",
        k: "vim.previous_line",
    })
    await openBlocks("a", 3)
    await session.press("j")
    await session.waitFor("j to cross into b", async () =>
        (await session.execute<string>("return window.caretBlockId()")) === "b")
    await session.press("k")
    await session.waitFor("k to cross back into a", async () =>
        (await session.execute<string>("return window.caretBlockId()")) === "a")
    expect(await session.execute("return window.rejected")).toEqual([])
})

test("Notion-like paragraph and document walks clamp to rendered blocks", async () => {
    await session.config({
        G: "vim.motion document_end",
        gg: "vim.motion document_start",
        "}": "vim.motion next_paragraph",
        "{": "vim.motion previous_paragraph",
    })
    await openBlocks("a", 1)
    await session.press("G")
    await session.waitFor("G to reach the last rendered block", async () =>
        (await session.execute<string>("return window.caretBlockId()")) === "c")
    await session.pressWithPause(["g", "g"])
    await session.waitFor("gg to reach the first rendered block", async () =>
        (await session.execute<string>("return window.caretBlockId()")) === "a")
    await session.press("}")
    await session.waitFor("} to reach the next paragraph", async () =>
        (await session.execute<string>("return window.caretBlockId()")) === "b")
    await session.press("{")
    await session.waitFor("{ to return to the previous paragraph", async () =>
        (await session.execute<string>("return window.caretBlockId()")) === "a")
    expect(await session.execute("return window.rejected")).toEqual([])
})

test("Notion-like V selects a wrapped block from a later caret position", async () => {
    await session.config({ V: "vim.visual_line_start" })
    await session.driver.get(pages.url("/wrapped"))
    await session.waitFor("the wrapped block", async () =>
        session.execute<boolean>("return Boolean(window.ready)"),
    )
    await session.execute(`
        const leaf = document.querySelector('[data-content-editable-leaf="true"]')
        const text = leaf.firstChild
        leaf.focus()
        getSelection().setBaseAndExtent(text, text.length, text, text.length)
        return true
    `)
    await session.press(Key.F8)
    await session.waitForMode("input")
    await session.press("V")
    const selected = await session.execute<string>("return document.getSelection().toString()")
    expect(selected).toContain("one two three")
    expect(await session.execute<boolean>("return document.getSelection().isCollapsed"))
        .toBe(false)
})

test("Notion-like V extends linewise selection across rendered blocks", async () => {
    await session.config({ V: "vim.visual_line_start" })
    await openBlocks("a", 1)
    await session.press("V")
    expect(await session.execute<string>("return document.getSelection().toString()"))
        .toContain("one")
    await session.press("j")
    expect(await session.execute<string>("return document.getSelection().toString()"))
        .toContain("two two")
    await session.press("j")
    expect(await session.execute<string>("return document.getSelection().toString()"))
        .toContain("three")
})

test("Notion-like soft o promotes the empty line to the next paragraph", async () => {
    await softNotionSettings()
    await session.config({ o: "vim.open_below" })
    await session.driver.get(pages.url("/notion-soft"))
    await session.waitFor("the Notion soft page", async () =>
        session.execute<boolean>("return Boolean(window.ready)"))
    await session.execute(`
        const leaf = document.getElementById("leaf")
        leaf.focus()
        const text = leaf.firstChild
        getSelection().setBaseAndExtent(text, text.length, text, text.length)
        return true
    `)
    await session.press(Key.F8)
    await session.waitForMode("input")
    await session.press("o")
    await session.waitForMode("insert")
    await session.press(Key.ENTER)
    await session.waitFor("the next paragraph block", async () =>
        (await session.execute<number>("return window.enterCount || 0")) === 1)
    await session.press("NEW")
    await session.waitFor("the new paragraph text", async () =>
        JSON.stringify(await session.execute<string[]>("return window.blockTexts()"))
            === JSON.stringify(["one", "NEW"]))
    expect(await session.execute<string | null>("return window.caretBlockId()"))
        .toBe("b")
    expect(await session.execute<number>("return window.shiftCount || 0")).toBe(1)
})

test("Notion-like soft O promotes the empty line above", async () => {
    await softNotionSettings()
    await session.config({ O: "vim.open_above" })
    await session.driver.get(pages.url("/notion-soft"))
    await session.waitFor("the Notion soft page", async () =>
        session.execute<boolean>("return Boolean(window.ready)"))
    await session.execute(`
        const leaf = document.getElementById("leaf")
        leaf.focus()
        const text = leaf.firstChild
        getSelection().setBaseAndExtent(text, 0, text, 0)
        return true
    `)
    await session.press(Key.F8)
    await session.waitForMode("input")
    await session.press("O")
    await session.waitForMode("insert")
    await session.press(Key.ENTER)
    await session.waitFor("the paragraph block above", async () =>
        (await session.execute<number>("return window.enterCount || 0")) === 1)
    await session.press("NEW")
    await session.waitFor("the new paragraph above", async () =>
        JSON.stringify(await session.execute<string[]>("return window.blockTexts()"))
            === JSON.stringify(["NEW", "one"]))
    expect(await session.execute<string | null>("return window.caretBlockId()"))
        .toBe("b")
})

test("Notion-like O on an empty block enters insert and opens above", async () => {
    await softNotionSettings()
    await session.config({ O: "vim.open_above" })
    await session.driver.get(pages.url("/notion-soft-empty"))
    await session.waitFor("the Notion soft page", async () =>
        session.execute<boolean>("return Boolean(window.ready)"))
    await session.execute(`
        const leaf = document.getElementById("leaf")
        leaf.focus()
        getSelection().setBaseAndExtent(leaf, 0, leaf, 0)
        return true
    `)
    await session.press(Key.F8)
    await session.waitForMode("input")
    await session.press("O")
    await session.waitForMode("insert")
    await session.press(Key.ENTER)
    await session.waitFor("the empty block above", async () =>
        (await session.execute<number>("return window.enterCount || 0")) === 1)
    await session.press("NEW")
    await session.waitFor("the new paragraph above the empty one", async () =>
        JSON.stringify(await session.execute<string[]>("return window.blockTexts()"))
            === JSON.stringify(["NEW", ""]))
    expect(await session.execute<string | null>("return window.caretBlockId()"))
        .toBe("b")
})

test("Notion-like wrapped lines move inside the block before crossing", async () => {
    await session.config({ j: "vim.next_line", k: "vim.previous_line" })
    await session.driver.get(pages.url("/wrapped"))
    await session.waitFor("the wrapped block", async () =>
        session.execute<boolean>("return Boolean(window.ready)"),
    )
    await session.execute(`
        const leaf = document.querySelector('[data-content-editable-leaf="true"]')
        const text = leaf.firstChild
        leaf.focus()
        getSelection().setBaseAndExtent(text, text.length, text, text.length)
        return true
    `)
    await session.press(Key.F8)
    await session.waitForMode("input")
    const before = await session.execute<number>("return window.caretTop()")
    await session.press("k")
    await session.waitFor("k to move up a visual line", async () =>
        (await session.execute<number>("return window.caretTop()")) < before - 1)
    // No synthetic ArrowUp: the browser moved within the block itself.
    expect(await session.execute("return window.accepted")).toEqual([])

    // The same from the very start of the wrapped block: Firefox clamps
    // forward line motion to the current line's end, so the one-character
    // step must take it into the next visual line.
    await session.execute(`
        const leaf = document.querySelector('[data-content-editable-leaf="true"]')
        const text = leaf.firstChild
        getSelection().setBaseAndExtent(text, 0, text, 0)
        return true
    `)
    const startTop = await session.execute<number>("return window.caretTop()")
    await session.press("j")
    await session.waitFor("j to move down from the block start", async () =>
        (await session.execute<number>("return window.caretTop()")) > startTop + 1)
    expect(await session.execute("return window.accepted")).toEqual([])
})

test("Notion-like undo and redo use the page's own history keys", async () => {
    await session.config({ u: "vim.undo", R: "vim.redo" })
    await openBlocks("a", 1)
    await session.press("u")
    await session.waitFor("undo to reach Notion", async () =>
        (await session.execute<string[]>("return window.accepted")).includes("undo"))
    await session.press("R")
    await session.waitFor("redo to reach Notion", async () =>
        (await session.execute<string[]>("return window.accepted")).includes("redo"))
    expect(await session.execute("return window.rejected")).toEqual([])
})

test("Notion-like async undo restores text with a collapsed caret", async () => {
    await session.config({ u: "vim.undo" })
    await session.driver.get(pages.url("/async-history"))
    await session.waitFor("the async history page", async () =>
        session.execute<boolean>("return Boolean(window.ready)"))
    await session.execute("return window.place(0)")
    await session.press(Key.F8)
    await session.waitForMode("input")
    await session.press("u")
    await session.waitFor("undo to restore asynchronously", async () =>
        (await session.execute<number>("return window.restores")) === 1)
    await session.waitFor("the restored range to collapse", async () =>
        session.execute<boolean>("return getSelection().isCollapsed"))
    expect(await session.execute<string>("return window.text()"))
        .toBe("hello world")
    expect(await session.execute<number>("return getSelection().focusOffset"))
        .toBe(0)
})

test("Notion-like dd clears the block and lets the page remove it", async () => {
    await session.config({ d: "vim.operator_start d" })
    await openBlocks("b", 1)
    await session.pressWithPause(["d", "d"])
    await session.waitFor("dd to remove the empty block", async () =>
        JSON.stringify(await session.execute<string[]>("return window.blockTexts()"))
            === JSON.stringify(["one", "three"]))
    expect(await session.execute("return window.rejected")).toEqual([])
    expect(await session.execute("return window.accepted")).toContain("Backspace")
})
