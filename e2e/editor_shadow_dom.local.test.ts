import { Key } from "selenium-webdriver"
import { EditorSession } from "./editor_session"
import { EditorPages } from "./editor_fixture"

jest.setTimeout(35000)

// Modern pages put ordinary text boxes inside web components, and their
// editors inside iframes. Both look like normal fields to the user but are
// a different tree to focus, selection and the editor commands. These cases
// pin open, closed, nested and dynamically attached roots, focus switching
// between hosts, and an iframe nested inside a shadow root.

const pages = new EditorPages({
    "/": `<!doctype html>
        <body>
        <div id="open-host"></div>
        <div id="closed-host"></div>
        <div id="nested-host"></div>
        <div id="dynamic-host"></div>
        <div id="first-host"></div>
        <div id="second-host"></div>
        <div id="frame-host"></div>
        <p id="outside">outside</p>
        <script>
            const attach = (id, html, mode = 'open') => {
                const root = document.getElementById(id).attachShadow({mode})
                root.innerHTML = html
                return root
            }
            const open = attach('open-host',
                '<textarea id="open-editor"></textarea>' +
                '<div contenteditable="true" id="open-rich">alpha beta</div>')
            const closed = attach('closed-host',
                '<textarea id="closed-editor"></textarea>' +
                '<div contenteditable="true" id="closed-rich">alpha beta</div>',
                'closed')
            const outer = attach('nested-host', '<div id="nested-inner"></div>')
            const inner = outer.querySelector('#nested-inner')
                .attachShadow({mode: 'open'})
            inner.innerHTML = '<div contenteditable="true" id="nested-rich">alpha beta</div>'
            const first = attach('first-host', '<textarea id="first-editor"></textarea>')
            const second = attach('second-host', '<textarea id="second-editor"></textarea>')
            const frameRoot = attach('frame-host', '<iframe id="shadow-frame" src="/frame"></iframe>')

            window.__shadow = {open, closed, inner, first, second, frameRoot}
            window.__makeDynamic = () => {
                window.__shadow.dynamic = attach('dynamic-host',
                    '<textarea id="dynamic-editor"></textarea>')
                return true
            }
            window.__shadowEditor = which => {
                const roots = {
                    open: __shadow.open,
                    closed: __shadow.closed,
                    nested: __shadow.inner,
                    dynamic: __shadow.dynamic,
                    first: __shadow.first,
                    second: __shadow.second,
                }
                const root = roots[which]
                const names = {
                    open: '#open-editor',
                    closed: '#closed-editor',
                    nested: '#nested-rich',
                    dynamic: '#dynamic-editor',
                    first: '#first-editor',
                    second: '#second-editor',
                }
                return root.querySelector(names[which])
            }
            window.__shadowText = which => {
                const e = __shadowEditor(which)
                return e.nodeName === 'TEXTAREA' ? e.value : e.textContent
            }
            window.__setShadowText = (which, text, offset = 0) => {
                const e = __shadowEditor(which)
                if (e.nodeName === 'TEXTAREA') {
                    e.value = text
                    e.setSelectionRange(offset, offset)
                } else {
                    e.textContent = text
                    const selection = document.getSelection()
                    selection.setBaseAndExtent(e.firstChild, offset, e.firstChild, offset)
                }
                e.focus()
                return true
            }
            window.__shadowCaret = which => {
                const e = __shadowEditor(which)
                if (e.nodeName === 'TEXTAREA') return e.selectionStart
                const selection = document.getSelection()
                const range = document.createRange()
                range.selectNodeContents(e)
                range.setEnd(selection.focusNode, selection.focusOffset)
                return range.toString().length
            }
        </script>
        </body>`,
    "/frame": `<!doctype html><body><textarea id="frame-editor"></textarea></body>`,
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

const text = (which: string) =>
    session.execute<string>(
        `return window.__shadowText(${JSON.stringify(which)})`,
    )

const caret = (which: string) =>
    session.execute<number>(
        `return window.__shadowCaret(${JSON.stringify(which)})`,
    )

async function openShadow(which: string, contents: string, offset = 0) {
    await session.config({
        x: "vim.delete_under_caret",
        w: "vim.forward_word",
        D: "vim.delete_to_line_end",
        v: "mode editorvisual",
    })
    await session.driver.get(pages.url("/"))
    if (which === "dynamic") {
        await session.execute("window.__makeDynamic(); return true")
    }
    await session.execute(`
        return window.__setShadowText(${JSON.stringify(which)},
            ${JSON.stringify(contents)}, ${offset})
    `)
    await session.press(Key.F8)
    await session.waitForMode("input")
}

test("x edits a textarea in an open shadow root", async () => {
    await openShadow("open", "alpha")
    await session.press("x")
    await session.waitFor(
        "the shadow textarea to change",
        async () => (await text("open")) === "lpha",
    )
    expect(await text("open")).toBe("lpha")
    // The host and the page outside the root are untouched.
    expect(
        await session.execute<string>(
            `return document.getElementById('outside').textContent`,
        ),
    ).toBe("outside")
})

test("w moves the caret in a closed shadow root", async () => {
    await openShadow("closed", "alpha beta gamma")
    await session.press("w")
    await session.waitFor(
        "the caret to reach beta",
        async () => (await caret("closed")) === 6,
    )
    expect(await caret("closed")).toBe(6)
})

test("D edits a contenteditable in an open shadow root", async () => {
    await openShadow("open", "alpha beta", 2)
    // Focus the rich editor, not the textarea that __setShadowText would use
    // for the same name.
    await session.execute(`
        const e = __shadow.open.querySelector('#open-rich')
        e.textContent = 'alpha beta'
        const selection = document.getSelection()
        selection.setBaseAndExtent(e.firstChild, 2, e.firstChild, 2)
        e.focus()
        return true
    `)
    await session.press(Key.F8)
    await session.waitForMode("input")
    await session.press("D")
    await session.waitFor(
        "the line rest to be deleted",
        async () =>
            (await session.execute<string>(
                `return __shadow.open.querySelector('#open-rich').textContent`,
            )) === "al",
    )
    expect(
        await session.execute<string>(
            `return __shadow.open.querySelector('#open-rich').textContent`,
        ),
    ).toBe("al")
})

test("x edits a contenteditable in nested shadow roots", async () => {
    await openShadow("nested", "alpha beta")
    await session.press("x")
    await session.waitFor(
        "the nested editor to change",
        async () => (await text("nested")) === "lpha beta",
    )
    expect(await text("nested")).toBe("lpha beta")
})

test("a shadow root attached after page load is discovered", async () => {
    await openShadow("dynamic", "alpha")
    await session.press("x")
    await session.waitFor(
        "the dynamic editor to change",
        async () => (await text("dynamic")) === "lpha",
    )
    expect(await text("dynamic")).toBe("lpha")
})

test("focus switching follows the active host", async () => {
    await session.config({ x: "vim.delete_under_caret" })
    await session.driver.get(pages.url("/"))
    await session.execute(`
        __setShadowText('first', 'alpha')
        __setShadowText('second', 'alpha')
        return true
    `)
    // The second host has focus from __setShadowText.
    await session.press(Key.F8)
    await session.waitForMode("input")
    await session.press("x")
    await session.waitFor(
        "the second editor to change",
        async () => (await text("second")) === "lpha",
    )
    expect(await text("first")).toBe("alpha")

    await session.execute("__setShadowText('first', 'alpha'); return true")
    await session.press(Key.F8)
    await session.waitForMode("input")
    await session.press("x")
    await session.waitFor(
        "the first editor to change",
        async () => (await text("first")) === "lpha",
    )
    expect(await text("second")).toBe("lpha")
})

test("visual mode edits a shadow editor", async () => {
    await openShadow("open", "alpha beta")
    await session.execute(`
        const e = __shadow.open.querySelector('#open-rich')
        e.textContent = 'alpha beta'
        const selection = document.getSelection()
        selection.setBaseAndExtent(e.firstChild, 0, e.firstChild, 0)
        e.focus()
        return true
    `)
    await session.press(Key.F8)
    await session.waitForMode("input")
    await session.press("v")
    await session.waitForMode("editorvisual")
    await session.press("l")
    await session.press("d")
    await session.waitFor(
        "the selected character to be deleted",
        async () =>
            (await session.execute<string>(
                `return __shadow.open.querySelector('#open-rich').textContent`,
            )) === "lpha beta",
    )
})

test("a caret anchored on the host declines rather than editing the root", async () => {
    await openShadow("open", "alpha")
    // Page editors sometimes re-render and leave the browser's selection on
    // an element above the block. The command must decline, not treat the
    // host as the editor.
    const anchored = await session.execute<boolean>(`
        const host = document.getElementById('open-host')
        const editor = __shadow.open.querySelector('#open-rich')
        editor.textContent = 'alpha'
        editor.focus()
        document.getSelection().setBaseAndExtent(host, 0, host, 0)
        return document.getSelection().focusNode === host
    `)
    expect(anchored).toBe(true)
    await session.press("x")
    // The page text and the shadow editor are both unchanged.
    expect(
        await session.execute<string>(
            `return document.getElementById('outside').textContent`,
        ),
    ).toBe("outside")
    expect(
        await session.execute<string>(
            `return __shadow.open.querySelector('#open-rich').textContent`,
        ),
    ).toBe("alpha")
})

test("an iframe inside a shadow root is discovered", async () => {
    await session.config({ x: "vim.delete_under_caret" })
    await session.driver.get(pages.url("/"))
    const frame = () => "__shadow.frameRoot.querySelector('#shadow-frame')"
    await session.waitFor("the shadow iframe", async () =>
        session.execute<boolean>(
            `return Boolean(${frame()}.contentDocument?.getElementById('frame-editor'))`,
        ),
    )
    await session.execute(`
        const e = ${frame()}.contentDocument.getElementById('frame-editor')
        e.value = 'alpha'
        e.setSelectionRange(0, 0)
        e.focus()
        return true
    `)
    await session.press(Key.F8)
    await session.waitForMode("input")
    await session.press("x")
    await session.waitFor(
        "the shadow iframe textarea to change",
        async () =>
            (await session.execute<string>(
                `return ${frame()}.contentDocument.getElementById('frame-editor').value`,
            )) === "lpha",
    )
})
