import { EditorSession } from "./editor_session"
import { EditorPages } from "./editor_fixture"

jest.setTimeout(35000)

// >> and << change the nesting of the list item under the caret by
// giving the page its own Tab / Shift-Tab, as Jira does interactively;
// outside lists they decline. The fake page below nests list items the
// way a real editor would, and counts the keys it receives.

const pages = new EditorPages({
    "/": `<!doctype html>
        <div contenteditable="true" id="rich"><p>plain paragraph</p><ul id="list"><li id="one">alpha</li><li id="two">beta</li></ul><ul id="multi"><li id="m1"><p>one</p></li><li id="m2"><p>two</p></li><li id="m3"><p>three</p></li></ul></div>
        <textarea id="plain"></textarea>
        <script>
            window.tabCount = 0
            document.getElementById("rich").addEventListener("keydown", event => {
                if (event.key !== "Tab") return
                const selection = document.getSelection()
                const element = selection.focusNode.nodeType === 1
                    ? selection.focusNode : selection.focusNode.parentElement
                const item = element && element.closest("li")
                if (!item) return
                event.preventDefault()
                window.tabCount++
                // Real editors keep their caret across the move; so does
                // this fake, or the next key would find no selection.
                const point = [selection.focusNode, selection.focusOffset]
                if (event.shiftKey) {
                    const outer = item.parentElement.closest("li")
                    if (outer) {
                        const wrapper = item.parentElement
                        outer.after(item)
                        if (!wrapper.firstChild) wrapper.remove()
                    }
                } else {
                    const previous = item.previousElementSibling
                    if (previous && previous.tagName === "LI") {
                        let sublist = previous.querySelector("ul")
                        if (!sublist) {
                            sublist = document.createElement("ul")
                            previous.appendChild(sublist)
                        }
                        sublist.appendChild(item)
                    }
                }
                selection.setBaseAndExtent(point[0], point[1], point[0], point[1])
            })
        </script>`,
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

async function openEditor() {
    await session.config({
        ">>": "vim.indent",
        "<<": "vim.outdent",
        v: "mode editorvisual",
        V: "vim.visual_line_start",
    })
    await session.open(pages.url("/"), "rich")
}

const place = (id: string, offset: number) => session.execute(`
    const element = document.getElementById(${JSON.stringify(id)})
    const node = element.firstChild && element.firstChild.nodeType === 3
        ? element.firstChild
        : element.querySelector("p").firstChild
    document.getSelection().setBaseAndExtent(node, ${offset}, node, ${offset})
    return true
`)

const nesting = () => session.execute<[string, number]>(`
    return [
        document.getElementById("list").innerHTML,
        window.tabCount,
    ]
`)

const multi = () => session.execute<[string, number]>(`
    return [
        document.getElementById("multi").innerHTML,
        window.tabCount,
    ]
`)

const waitForNesting = async (expected: [string, number]) => {
    await session.waitFor(`list nesting ${JSON.stringify(expected)}`, async () =>
        JSON.stringify(await nesting()) === JSON.stringify(expected))
    expect(await nesting()).toEqual(expected)
}

const waitForMulti = async (expected: [string, number]) => {
    await session.waitFor(`multi nesting ${JSON.stringify(expected)}`, async () =>
        JSON.stringify(await multi()) === JSON.stringify(expected))
    expect(await multi()).toEqual(expected)
}

const resetTabs = () => session.execute("window.tabCount = 0")

test(">> nests the list item under the caret through the page's Tab", async () => {
    await openEditor()
    await place("two", 1)
    await session.pressWithPause([">", ">"])
    await waitForNesting(['<li id="one">alpha<ul><li id="two">beta</li></ul></li>', 1])
})

test("<< lifts a nested item back out", async () => {
    await openEditor()
    await place("two", 1)
    await session.pressWithPause([">", ">"])
    await waitForNesting(['<li id="one">alpha<ul><li id="two">beta</li></ul></li>', 1])
    await session.pressWithPause(["<", "<"])
    await waitForNesting(['<li id="one">alpha</li><li id="two">beta</li>', 2])
})

test(">> declines in a paragraph without giving the page a Tab", async () => {
    await openEditor()
    const text = await session.execute<string>(`
        const paragraph = document.querySelector("#rich p")
        const node = paragraph.firstChild
        document.getSelection().setBaseAndExtent(node, 3, node, 3)
        return paragraph.textContent
    `)
    await session.pressWithPause([">", ">"])
    await session.waitForMode("input")
    expect(await nesting()).toEqual(['<li id="one">alpha</li><li id="two">beta</li>', 0])
    expect(text).toBe("plain paragraph")
})

test("visual line > indents the first selected line", async () => {
    await openEditor()
    await place("two", 1)
    await session.press("V")
    await session.waitForMode("editorvisualline")
    await session.press(">")
    await session.waitForMode("input")
    await waitForNesting(['<li id="one">alpha<ul><li id="two">beta</li></ul></li>', 1])
})

test("visual line > indents every selected line, not just the anchor", async () => {
    await openEditor()
    await place("two", 1)
    await session.press("V")
    await session.waitForMode("editorvisualline")
    await session.press("k")
    await session.press(">")
    await session.waitForMode("input")
    // The selection reaches from the anchor on "two" up to "one": both
    // lines are indented bottom-up, so "two" nests under "one" and
    // "one", the first item, declines. The page counts the Tab it was
    // offered for both lines, including the declined one.
    await waitForNesting(['<li id="one">alpha<ul><li id="two">beta</li></ul></li>', 2])
})

test("visual line > indents every line of a linewise selection", async () => {
    await openEditor()
    await place("m1", 1)
    await session.press("V")
    await session.waitForMode("editorvisualline")
    await session.press("j")
    await session.press(">")
    await session.waitForMode("input")
    // Bottom-up: m2 nests under m1 first; m1, having no previous
    // sibling, then declines.
    await waitForMulti([
        '<li id="m1"><p>one</p><ul><li id="m2"><p>two</p></li></ul></li><li id="m3"><p>three</p></li>',
        2,
    ])
})

test("visual line > indents three selected lines bottom-up", async () => {
    await openEditor()
    await place("m1", 1)
    await session.press("V")
    await session.waitForMode("editorvisualline")
    await session.press("j", "j")
    await session.press(">")
    await session.waitForMode("input")
    await waitForMulti([
        '<li id="m1"><p>one</p><ul><li id="m2"><p>two</p><ul><li id="m3"><p>three</p></li></ul></li></ul></li>',
        3,
    ])
})

test("visual line < outdents every selected line top-down", async () => {
    await openEditor()
    await place("m1", 1)
    await session.press("V")
    await session.waitForMode("editorvisualline")
    await session.press("j", "j")
    await session.press(">")
    await session.waitForMode("input")
    await waitForMulti([
        '<li id="m1"><p>one</p><ul><li id="m2"><p>two</p><ul><li id="m3"><p>three</p></li></ul></li></ul></li>',
        3,
    ])
    // The caret returned to the first line, so select all three again.
    await resetTabs()
    await session.press("V")
    await session.waitForMode("editorvisualline")
    await session.press("j", "j")
    await session.press("<")
    await session.waitForMode("input")
    // Top-down: m1 is already top-level and declines; m2 lifts out and
    // takes m3 with it; m3 then lifts out of m2, leaving three siblings.
    await waitForMulti([
        '<li id="m1"><p>one</p></li><li id="m2"><p>two</p></li><li id="m3"><p>three</p></li>',
        3,
    ])
})

test("visual > indents every line of a character selection", async () => {
    await openEditor()
    await place("m1", 1)
    await session.press("v")
    await session.waitForMode("editorvisual")
    await session.press("j")
    await session.press(">")
    await session.waitForMode("input")
    await waitForMulti([
        '<li id="m1"><p>one</p><ul><li id="m2"><p>two</p></li></ul></li><li id="m3"><p>three</p></li>',
        2,
    ])
})

test(">> declines in a textarea", async () => {
    await openEditor()
    await session.focus("plain")
    const value = await session.text("plain")
    await session.pressWithPause([">", ">"])
    await session.waitForMode("input")
    expect(await session.text("plain")).toBe(value)
})
