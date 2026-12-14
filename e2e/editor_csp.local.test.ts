/**
 * Model editors on a strict-CSP page.
 *
 * Firefox applies the page's Content-Security-Policy to `window.eval` from a
 * content script (Bug 1591983). The Ace and CodeMirror 6 bridges must reach
 * the page's own objects through `wrappedJSObject`, never by evaluating a
 * string, or every command silently declines on pages like the AWS console.
 *
 * This suite serves the real sandboxes with `script-src 'self'` and no
 * `'unsafe-eval'`, then drives motions, edits and history. It is the
 * regression guard for the page-realm bridge mechanism itself.
 */
import { existsSync } from "fs"
import { join } from "path"
import { EditorSession } from "./editor_session"
import { EditorPages } from "./editor_fixture"

jest.setTimeout(45000)

const dist = join(__dirname, "sandboxes", "dist")
const aceBundle = join(dist, "ace-code.js")
const cm6Bundle = join(dist, "codemirror-basic.js")
const ready = existsSync(aceBundle) && existsSync(cm6Bundle)

const page = (bundle: string): string => `<!doctype html>
    <div id="editor"></div>
    <script src="/sandbox/${bundle}"></script>`

/** A console-grade policy: same-origin scripts and styles only, and no
 * `'unsafe-eval'`. The page's own bundle still loads as an external file. */
const strictCsp = {
    "Content-Security-Policy": [
        "default-src 'none'",
        "script-src 'self'",
        "style-src 'self' 'unsafe-inline'",
        "img-src 'self' data:",
        "font-src 'self' data:",
        "connect-src 'self'",
    ].join("; "),
}

const pages = new EditorPages(
    {
        "/ace": page("ace-code.js"),
        "/cm6": page("codemirror-basic.js"),
    },
    { "/sandbox/": dist },
    { "/ace": strictCsp, "/cm6": strictCsp },
)

const initial = "hello code world\nsecond line"

let session: EditorSession
const cspTest = ready ? test : test.skip

beforeAll(async () => {
    if (!ready) return
    await pages.listen()
    session = await EditorSession.start()
})
beforeEach(async () => {
    if (!ready) return
    await session.config()
})
afterAll(async () => {
    if (!ready) return
    await session.stop()
    await pages.close()
})
afterEach(() => session.reset())

async function open(path: string, id: string): Promise<void> {
    await session.open(pages.url(path), id)
    const reset = await session.execute<boolean>(
        `return window.reset(${JSON.stringify(initial)})`,
    )
    expect(reset).toBe(true)
}

const docText = (): Promise<string> =>
    session.execute<string>("return window.docText()")

const caret = (): Promise<number> =>
    session.execute<number>("return window.caret()")

async function place(needle: string, offset = 0): Promise<void> {
    const placed = await session.execute<boolean>(
        `return window.placeAt(${JSON.stringify(needle)}, ${offset})`,
    )
    expect(placed).toBe(true)
    await session.execute(`
        return new Promise(resolve =>
            requestAnimationFrame(() =>
                requestAnimationFrame(() => setTimeout(resolve, 0))))`)
}

const expectCaret = async (offset: number): Promise<void> => {
    await session.waitFor(
        `caret ${offset}`,
        async () => (await caret()) === offset,
    )
    expect(await caret()).toBe(offset)
}

const expectText = async (text: string): Promise<void> => {
    await session.waitFor(
        `document ${JSON.stringify(text)}`,
        async () => (await docText()) === text,
    )
    expect(await docText()).toBe(text)
}

cspTest("Ace motions reach the session on a strict-CSP page", async () => {
    await open("/ace", "ace-editor")
    await place("code")
    // `l` moves one character right; `j` keeps that column on line two.
    const column = initial.indexOf("code") + 1
    await session.press("l")
    await expectCaret(column)
    await session.press("j")
    await expectCaret(initial.indexOf("second line") + column)
})

cspTest("Ace edits and undo run through the session on a strict-CSP page", async () => {
    await open("/ace", "ace-editor")
    await place("code")
    await session.press("l")
    await session.press("x")
    await expectText("hello cde world\nsecond line")
    await session.press("u")
    await expectText(initial)
})

cspTest("CM6 motions reach the view on a strict-CSP page", async () => {
    await open("/cm6", "cm-content")
    await place("code")
    const column = initial.indexOf("code") + 1
    await session.press("l")
    await expectCaret(column)
    await session.press("j")
    await expectCaret(initial.indexOf("second line") + column)
})

cspTest("CM6 edits and history reach the view on a strict-CSP page", async () => {
    await open("/cm6", "cm-content")
    await place("code")
    await session.press("l")
    await session.press("x")
    await expectText("hello cde world\nsecond line")
    await session.press("u")
    await expectText(initial)
})
