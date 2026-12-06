import { EditorSession } from "./editor_session"
import { EditorPages } from "./editor_fixture"

jest.setTimeout(35000)

// i' and a' select inside or around a single-quoted string, with
// Jira-style curly ‘’ as their open and close, and i`/a` do the same for
// backticks, which have no curly variants. Escaped quotes never pair.

const pages = new EditorPages({
    "/rich": '<div contenteditable="true" id="editor"><p>keep \'old\' tail</p><p>say <strong>\'bold </strong><em>and italic\'</em> done</p><p>code `x = 1` here</p><p>say ‘curly single’ done</p><p>see <code id="cs">let x = 1</code> now</p><p>adf <span class="code" spellcheck="false" id="csa">let y = 2</span> end</p></div>',
    "/plain": '<textarea id="editor"></textarea>',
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

async function openEditor(path: string) {
    await session.config({
        v: "mode editorvisual",
        c: "vim.operator_start c",
        d: "vim.operator_start d",
    })
    await session.open(pages.url(`/${path}`), "editor")
}

const selectedText = () => session.execute<string>(
    'return document.getSelection().toString()')

const waitForSelected = async (expected: string) => {
    await session.waitFor(`selection ${JSON.stringify(expected)}`, async () =>
        (await selectedText()) === expected)
    expect(await selectedText()).toBe(expected)
}

const startVisual = async () => {
    await session.press("v")
    await session.waitForMode("editorvisual")
}

const startOperator = async (key: "c" | "d") => {
    await session.press(key)
    await session.waitForMode("editoroperator")
}

test("vi' selects inside a single-quoted string in rich text", async () => {
    await openEditor("rich")
    await session.execute(`
        const text = document.querySelector("#editor p").firstChild
        document.getSelection().setBaseAndExtent(text, 7, text, 7)
        return true
    `)
    await startVisual()
    await session.press("i", "'")
    await waitForSelected("old")
    await session.press("v")
    await session.press("a", "'")
    await waitForSelected("'old'")
})

test("vi' spans inline formatting", async () => {
    await openEditor("rich")
    const html = await session.execute<string>(`
        const editor = document.getElementById("editor")
        const text = editor.querySelector("em").firstChild
        document.getSelection().setBaseAndExtent(text, 4, text, 4)
        return editor.innerHTML
    `)
    await startVisual()
    await session.press("i", "'")
    await waitForSelected("bold and italic")
    expect(await session.html("editor")).toBe(html)
})

test("ci' changes the quoted contents and keeps the quotes", async () => {
    await openEditor("rich")
    await session.execute(`
        const text = document.querySelector("#editor p").firstChild
        document.getSelection().setBaseAndExtent(text, 7, text, 7)
        return true
    `)
    await startOperator("c")
    await session.press("i", "'")
    await session.waitForMode("insert")
    await session.press("n", "e", "w")
    await session.waitFor("inserted text", async () =>
        (await session.html("editor")).includes("<p>keep 'new' tail</p>"))
    expect(await session.html("editor")).toContain("<p>keep 'new' tail</p>")
})

test("da' deletes the quotes with their contents", async () => {
    await openEditor("plain")
    const value = "a 'quoted' b"
    await session.execute(`
        const editor = document.getElementById("editor")
        editor.value = ${JSON.stringify(value)}
        editor.setSelectionRange(4, 4)
        return true
    `)
    await startOperator("d")
    await session.press("a", "'")
    await session.waitForMode("input")
    await session.waitFor("deleted quote", async () =>
        (await session.text("editor")) === "a  b")
    expect(await session.text("editor")).toBe("a  b")
})

test("vi` selects inside backticks", async () => {
    await openEditor("rich")
    await session.execute(`
        const text = [...document.querySelectorAll("#editor p")][2].firstChild
        document.getSelection().setBaseAndExtent(text, 6, text, 6)
        return true
    `)
    await startVisual()
    await session.press("i", "`")
    await waitForSelected("x = 1")
    await session.press("v")
    await session.press("a", "`")
    await waitForSelected("`x = 1`")
})

test("i' finds Jira-style curly single quotes", async () => {
    await openEditor("rich")
    await session.execute(`
        const text = [...document.querySelectorAll("#editor p")][3].firstChild
        document.getSelection().setBaseAndExtent(text, 6, text, 6)
        return true
    `)
    await startVisual()
    await session.press("i", "'")
    await waitForSelected("curly single")
})

test("i' ignores escaped single quotes", async () => {
    await openEditor("plain")
    const value = "'one \\'two\\' three'"
    await session.execute(`
        const editor = document.getElementById("editor")
        editor.value = ${JSON.stringify(value)}
        editor.setSelectionRange(3, 3)
        return true
    `)
    await startVisual()
    await session.press("i", "'")
    await waitForSelected("one \\'two\\' three")
})

test("i` selects the contents of a code span Jira made from backticks", async () => {
    await openEditor("rich")
    await session.execute(`
        const code = document.getElementById("cs")
        const text = code.firstChild
        document.getSelection().setBaseAndExtent(text, 4, text, 4)
        return true
    `)
    await startVisual()
    await session.press("i", "`")
    await waitForSelected("let x = 1")
    expect(await session.execute<boolean>(`
        const code = document.getElementById("cs")
        const range = document.getSelection().getRangeAt(0)
        return code.contains(range.startContainer) && code.contains(range.endContainer)
    `)).toBe(true)
})

test("a` selects the code span element, its delimiters having become it", async () => {
    await openEditor("rich")
    await session.execute(`
        const code = document.getElementById("cs")
        const text = code.firstChild
        document.getSelection().setBaseAndExtent(text, 4, text, 4)
        return true
    `)
    await startVisual()
    await session.press("a", "`")
    expect(await session.execute<[string, number, number]>(`
        const code = document.getElementById("cs")
        const range = document.getSelection().getRangeAt(0)
        return [
            range.startContainer.nodeName,
            range.startOffset,
            range.endOffset,
        ]
    `)).toEqual(["P", 1, 2])
})

test("ci` replaces a code span's contents; the format survives where the page keeps it", async () => {
    await openEditor("rich")
    await session.execute(`
        const code = document.getElementById("cs")
        const text = code.firstChild
        document.getSelection().setBaseAndExtent(text, 4, text, 4)
        return true
    `)
    await startOperator("c")
    await session.press("i", "`")
    await session.waitForMode("insert")
    await session.press("N", "E", "W")
    await session.waitFor("NEW in the code span", async () =>
        (await session.html("editor")).includes("see NEW"))
    const html = await session.html("editor")
    expect(html).toContain("see NEW")
    expect(html).not.toContain("let x = 1")
    // The code FORMAT itself is kept by the page's editor: validated
    // against real ProseMirror, whose model retains the code mark.
    // The plain fixture has no editor, so Firefox's native deletion
    // drops the emptied element.
})

test("da` removes the whole code span", async () => {
    await openEditor("rich")
    await session.execute(`
        const code = document.getElementById("cs")
        const text = code.firstChild
        document.getSelection().setBaseAndExtent(text, 4, text, 4)
        return true
    `)
    await startOperator("d")
    await session.press("a", "`")
    await session.waitForMode("input")
    await session.waitFor("removed code span", async () =>
        (await session.html("editor")).includes("<p>see &nbsp;now</p>"))
    // Firefox's native fallback keeps the surrounding space as &nbsp;.
    expect(await session.html("editor")).toContain("<p>see &nbsp;now</p>")
})

test("i` still finds the code span from directly after it", async () => {
    await openEditor("rich")
    await session.execute(`
        const code = document.getElementById("cs")
        document.getSelection().setBaseAndExtent(code.parentNode, 2, code.parentNode, 2)
        return true
    `)
    await startVisual()
    await session.press("i", "`")
    await waitForSelected("let x = 1")
})

test("i` finds the code span from directly after it, caret in the next text", async () => {
    await openEditor("rich")
    await session.execute(`
        const code = document.getElementById("cs")
        const after = code.nextSibling
        document.getSelection().setBaseAndExtent(after, 0, after, 0)
        return true
    `)
    await startVisual()
    await session.press("i", "`")
    await waitForSelected("let x = 1")
})

test("i` finds the code span from directly before it, caret in the previous text", async () => {
    await openEditor("rich")
    await session.execute(`
        const code = document.getElementById("cs")
        const before = code.previousSibling
        document.getSelection().setBaseAndExtent(before, before.length, before, before.length)
        return true
    `)
    await startVisual()
    await session.press("i", "`")
    await waitForSelected("let x = 1")
})

test("i' jumps to the first quoted string later on the caret's line", async () => {
    await openEditor("rich")
    await session.execute(`
        const text = document.querySelector("#editor p").firstChild
        document.getSelection().setBaseAndExtent(text, 0, text, 0)
        return true
    `)
    await startVisual()
    await session.press("i", "'")
    await waitForSelected("old")
})

test("i` jumps to the first code span later on the caret's line", async () => {
    await openEditor("rich")
    await session.execute(`
        const paragraph = [...document.querySelectorAll("#editor p")][4]
        const text = paragraph.firstChild
        document.getSelection().setBaseAndExtent(text, 0, text, 0)
        return true
    `)
    await startVisual()
    await session.press("i", "`")
    await waitForSelected("let x = 1")
    await session.press("v")
    await session.press("a", "`")
    expect(await session.execute<[string, number, number]>(`
        const code = document.getElementById("cs")
        const range = document.getSelection().getRangeAt(0)
        return [range.startContainer.nodeName, range.startOffset, range.endOffset]
    `)).toEqual(["P", 1, 2])
})

test("i` and a` take Atlassian's span.code, the markup Jira really renders", async () => {
    await openEditor("rich")
    await session.execute(`
        const span = document.getElementById("csa")
        const text = span.firstChild
        document.getSelection().setBaseAndExtent(text, 4, text, 4)
        return true
    `)
    await startVisual()
    await session.press("i", "`")
    await waitForSelected("let y = 2")
    expect(await session.execute<boolean>(`
        const span = document.getElementById("csa")
        const range = document.getSelection().getRangeAt(0)
        return span.contains(range.startContainer) && span.contains(range.endContainer)
    `)).toBe(true)
    await session.press("v")
    await session.press("a", "`")
    expect(await session.execute<[string, number, number]>(`
        const span = document.getElementById("csa")
        const range = document.getSelection().getRangeAt(0)
        return [
            range.startContainer.nodeName,
            range.startOffset,
            range.endOffset,
        ]
    `)).toEqual(["P", 1, 2])
})

test("ci` changes the contents of Jira's span.code", async () => {
    await openEditor("rich")
    await session.execute(`
        const span = document.getElementById("csa")
        const text = span.firstChild
        document.getSelection().setBaseAndExtent(text, 4, text, 4)
        return true
    `)
    await startOperator("c")
    await session.press("i", "`")
    await session.waitForMode("insert")
    await session.press("N", "E", "W")
    await session.waitFor("NEW in span.code", async () =>
        (await session.html("editor")).includes("adf NEW"))
    const html = await session.html("editor")
    expect(html).toContain("adf NEW")
    expect(html).not.toContain("let y = 2")
    // Whether the span's code formatting survives the replacement is
    // the page's own doing: real Jira keeps the code mark. The plain
    // fixture has no editor, so Firefox's native deletion may drop the
    // emptied span, as it drops an emptied <code>.
})

test("da` removes the whole span.code", async () => {
    await openEditor("rich")
    await session.execute(`
        const span = document.getElementById("csa")
        const text = span.firstChild
        document.getSelection().setBaseAndExtent(text, 4, text, 4)
        return true
    `)
    await startOperator("d")
    await session.press("a", "`")
    await session.waitForMode("input")
    await session.waitFor("removed span.code", async () => {
        const html = await session.html("editor")
        return !html.includes("let y = 2") && !html.includes('class="code"')
    })
    const html = await session.html("editor")
    expect(html).not.toContain("let y = 2")
    expect(html).not.toContain('class="code"')
})

test("i` jumps to Jira's span.code later on the caret's line", async () => {
    await openEditor("rich")
    await session.execute(`
        const span = document.getElementById("csa")
        const text = span.parentNode.firstChild
        document.getSelection().setBaseAndExtent(text, 0, text, 0)
        return true
    `)
    await startVisual()
    await session.press("i", "`")
    await waitForSelected("let y = 2")
})

test("a literal backtick pair on the line beats a code span further along", async () => {
    await openEditor("rich")
    await session.execute(`
        const paragraph = document.getElementById("editor")
        const backtick = String.fromCharCode(96)
        paragraph.insertAdjacentHTML("beforeend",
            "<p id='mixed'>tick " + backtick + "lit" + backtick +
            " mid <code id='cs2'>code</code> end</p>")
        const text = document.getElementById("mixed").firstChild
        document.getSelection().setBaseAndExtent(text, 0, text, 0)
        return true
    `)
    await startVisual()
    await session.press("i", "`")
    await waitForSelected("lit")
})

test("i\" finds a pair whose opener Jira smartened into a close-shaped quote", async () => {
    await openEditor("rich")
    await session.execute(`
        const paragraph = document.getElementById("editor")
        paragraph.insertAdjacentHTML("beforeend",
            "<p id='misdirected'>i\u201Dabc\u201D rest</p>")
        const text = document.getElementById("misdirected").firstChild
        document.getSelection().setBaseAndExtent(text, 3, text, 3)
        return true
    `)
    await startVisual()
    await session.press("i", '"')
    await waitForSelected("abc")
})

test("i' finds a pair whose opener Jira smartened into a close-shaped quote", async () => {
    await openEditor("rich")
    await session.execute(`
        const paragraph = document.getElementById("editor")
        paragraph.insertAdjacentHTML("beforeend",
            "<p id='misdirected-single'>x\u2019abc\u2019 rest</p>")
        const text = document.getElementById("misdirected-single").firstChild
        document.getSelection().setBaseAndExtent(text, 3, text, 3)
        return true
    `)
    await startVisual()
    await session.press("i", "'")
    await waitForSelected("abc")
})
