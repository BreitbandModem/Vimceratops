import { existsSync, readFileSync } from "fs"
import { join } from "path"
import { Key } from "selenium-webdriver"
import { EditorSession } from "./editor_session"
import { EditorPages } from "./editor_fixture"

jest.setTimeout(45000)

// The CM6 model adapter reads `view.state` instead of driving the editor's
// virtualised contenteditable through the rich path. These cases exercise the
// production probe against the real CodeMirror 6 sandbox: motions, line
// operations, search and history must land in the model, not in a DOM range
// that CM6 will later discard.
const bundlePath = join(__dirname, "sandboxes", "dist", "codemirror-basic.js")
const ready = existsSync(bundlePath)
const cm6Test = ready ? test : test.skip
const bundle = ready
    ? readFileSync(bundlePath, "utf8").replace(/<\/script/gi, "<\\/script")
    : ""

const initial = "alpha beta gamma\nsecond line\nthird line"

const page = (script = "") => `<!doctype html>
    <style>[contenteditable]{white-space:pre-wrap}</style>
    <div id="editor"></div>
    <script>${bundle}</script>
    <script>${script}</script>`

const pages = new EditorPages({
    "/": page(),
    // The same editor with every discovery channel removed: the resolver must
    // fall through to the rich/decline path instead of trusting the DOM.
    "/no-view": page(`
        delete window.view
        document.querySelectorAll(".cm-content").forEach(
            element => { delete element.cmTile })
    `),
})

let session: EditorSession

beforeAll(async () => {
    if (!ready) return
    await pages.listen()
    session = await EditorSession.start()
})
beforeEach(async () => {
    if (!ready) return
    await session.config({ "/": "vim.search beta" }, {
        inputmodeblockunmapped: "true",
    })
})
afterAll(async () => {
    if (!ready) return
    await session.stop()
    await pages.close()
})
afterEach(() => session.reset())

async function open(path = "/"): Promise<void> {
    await session.open(pages.url(path), "cm-content")
    await session.execute<boolean>(
        `return window.reset(${JSON.stringify(initial)})`)
}

const docText = (): Promise<string> =>
    session.execute<string>("return window.docText()")
const caret = (): Promise<number> =>
    session.execute<number>("return window.caret()")
const range = (): Promise<{ anchor: number; focus: number; text: string }> =>
    session.execute("return window.range()")

async function place(needle: string, offset = 0): Promise<void> {
    const placed = await session.execute<boolean>(
        `return window.placeAt(${JSON.stringify(needle)}, ${offset})`)
    expect(placed).toBe(true)
    await session.execute(`
        return new Promise(resolve =>
            requestAnimationFrame(() =>
                requestAnimationFrame(() => setTimeout(resolve, 0))))`)
}

const expectText = async (text: string): Promise<void> => {
    await session.waitFor(
        `CM6 document ${JSON.stringify(text)}`,
        async () => (await docText()) === text,
    )
    expect(await docText()).toBe(text)
}

const expectCaret = async (offset: number): Promise<void> => {
    await session.waitFor(
        `CM6 caret ${offset}`,
        async () => (await caret()) === offset,
    )
    expect(await caret()).toBe(offset)
}

async function pressControl(key: string): Promise<void> {
    await session.driver.actions()
        .keyDown(Key.CONTROL)
        .sendKeys(key)
        .keyUp(Key.CONTROL)
        .perform()
}

const promptDisplay = () =>
    session.execute<string>(
        'return document.getElementById("vimceratops-commandline")?.style.display ?? "missing"',
    )

/** Drive the real / prompt through the guest commandline. */
async function promptSearch(query: string): Promise<void> {
    await session.press("/")
    await session.waitFor("the commandline to own focus", async () =>
        await session.execute<boolean>(
            'return document.activeElement === document.querySelector("#vimceratops-commandline input")',
        ))
    await session.press(query)
    await session.press(Key.ENTER)
    await session.waitFor("the commandline to close", async () =>
        (await promptDisplay()) === "none")
}

cm6Test("motions move the CM6 model caret", async () => {
    await open()
    await place("alpha")
    await session.press("w")
    await session.waitForMode("input")
    await expectCaret(initial.indexOf("beta"))
    await session.press("$")
    await session.waitForMode("input")
    await expectCaret(initial.indexOf("\n"))
})

cm6Test("dd, cc and p/P edit the CM6 document", async () => {
    await open()
    await place("beta")
    await session.press("d")
    await session.waitForMode("editoroperator")
    await session.press("d")
    await session.waitForMode("input")
    await expectText("second line\nthird line")

    await session.execute<boolean>(
        `return window.reset(${JSON.stringify(initial)})`)
    await place("beta")
    await session.press("c")
    await session.waitForMode("editoroperator")
    await session.press("c")
    await session.waitForMode("insert")
    await session.press(Key.ESCAPE)
    await session.waitForMode("input")
    await expectText("\nsecond line\nthird line")

    await session.execute<boolean>(
        `return window.reset(${JSON.stringify(initial)})`)
    await place("beta")
    await session.press("y")
    await session.waitForMode("editoroperator")
    await session.press("y")
    await session.waitForMode("input")
    await session.press("p")
    await session.waitForMode("input")
    await expectText(
        "alpha beta gamma\nalpha beta gamma\nsecond line\nthird line")

    await place("second")
    await session.press("P")
    await session.waitForMode("input")
    await expectText(
        "alpha beta gamma\nalpha beta gamma\nalpha beta gamma\nsecond line\nthird line")
})

cm6Test("visual-line delete edits whole CM6 lines", async () => {
    await open()
    await place("second")
    await session.press("V")
    await session.waitForMode("editorvisualline")
    await session.press("d")
    await session.waitForMode("input")
    await expectText("alpha beta gamma\nthird line")
})

cm6Test("search selects the model range", async () => {
    await open()
    await place("alpha")
    await session.press("/")
    await session.waitForMode("input")
    await session.waitFor("the CM6 range to select beta", async () =>
        JSON.stringify(await range()) === JSON.stringify({
            anchor: initial.indexOf("beta"),
            focus: initial.indexOf("beta") + "beta".length,
            text: "beta",
        }))
    expect(await range()).toEqual({
        anchor: initial.indexOf("beta"),
        focus: initial.indexOf("beta") + "beta".length,
        text: "beta",
    })
})

cm6Test("undo and redo restore the CM6 document and caret", async () => {
    await open()
    await place("beta")
    await session.press("x")
    await session.waitForMode("input")
    await expectText("alpha eta gamma\nsecond line\nthird line")
    await session.press("u")
    await session.waitForMode("input")
    await expectText(initial)
    await expectCaret(initial.indexOf("beta"))
    await pressControl("r")
    await session.waitForMode("input")
    await expectText("alpha eta gamma\nsecond line\nthird line")
})

cm6Test("the / prompt searches the CM6 model", async () => {
    await session.config({ "/": "prompt_search forward" })
    await open()
    await place("alpha")
    await promptSearch("beta")
    await session.waitFor("the CM6 range to select beta", async () =>
        JSON.stringify(await range()) === JSON.stringify({
            anchor: initial.indexOf("beta"),
            focus: initial.indexOf("beta") + "beta".length,
            text: "beta",
        }))
    expect(await range()).toEqual({
        anchor: initial.indexOf("beta"),
        focus: initial.indexOf("beta") + "beta".length,
        text: "beta",
    })
})

cm6Test("linewise o reverses direction and k extends backwards", async () => {
    await open()
    await place("second")
    await session.press("V")
    await session.waitForMode("editorvisualline")
    await session.press("o")
    const reversed = await range()
    expect(reversed.anchor).toBeGreaterThan(reversed.focus)
    await session.press("k")
    const extended = await range()
    expect(extended.anchor).toBeGreaterThan(extended.focus)
    expect(extended.text).toContain("alpha beta gamma")
    expect(extended.text).toContain("second line")
})

cm6Test("y restores the CM6 caret after a word yank", async () => {
    await open()
    await place("beta")
    await session.press("y")
    await session.waitForMode("editoroperator")
    await session.press("i")
    await session.press("w")
    await session.waitForMode("input")
    await expectCaret(initial.indexOf("beta"))
})

cm6Test("a CM6 page without a reachable view takes the fallback path", async () => {
    await open("/no-view")
    await place("beta")
    await session.press("x")
    await session.waitForMode("input")
    // The rich/decline path may edit the rendered DOM or leave it untouched;
    // what matters is that it never throws and never mistakes the virtualised
    // content for a flat value. The CM6 sandbox currently edits through the
    // rich cascade, so both outcomes are accepted here.
    const text = await docText()
    expect([initial, "alpha eta gamma\nsecond line\nthird line"])
        .toContain(text)
})
