import { By, Key } from "selenium-webdriver"
import { EditorSession } from "./editor_session"
import { EditorPages } from "./editor_fixture"

jest.setTimeout(35000)

// Same-origin iframes are ordinary documents to the page, but their fields
// belong to another Window: `instanceof HTMLInputElement` is false there and
// editor state must not be read from the top document. Unlike Tridactyl's
// top-frame listeners, the guest is injected into every frame, so a
// cross-origin editor is handled by its own content script.
//
// Page-side assertions run in the top frame and reach into same-origin
// frame documents through contentDocument, as the content script does.

const pages = new EditorPages({
    "/": `<!doctype html>
        <body>
        <iframe id="frame" src="/plain"></iframe>
        <iframe id="nested" src="/nested"></iframe>
        <textarea id="top-editor"></textarea>
        <div id="dynamic-slot"></div>
        </body>`,
    "/plain": `<!doctype html><body>
        <textarea id="frame-editor"></textarea>
        <div contenteditable="true" id="frame-rich">alpha beta</div>
        </body>`,
    "/nested": `<!doctype html><body>
        <textarea id="outer-editor">outer</textarea>
        <iframe id="inner" src="/plain"></iframe>
        </body>`,
})

const crossOrigin = new EditorPages({
    "/": `<!doctype html><body><textarea id="other-editor"></textarea></body>`,
})

let session: EditorSession

beforeAll(async () => {
    await pages.listen()
    await crossOrigin.listen()
    session = await EditorSession.start()
})
afterAll(async () => {
    await session.stop()
    await pages.close()
    await crossOrigin.close()
})
afterEach(() => session.reset())

const frameDocument = (id: string) =>
    `document.getElementById(${JSON.stringify(id)}).contentDocument`

async function waitForFrame(id: string, innerId = "frame-editor") {
    await session.waitFor(`the ${id} frame`, async () =>
        session.execute<boolean>(`return Boolean(${frameDocument(id)}
            ?.getElementById(${JSON.stringify(innerId)}))`),
    )
}

/** The frame's own content script applies its settings and test config
 * asynchronously; F8 is dropped before that, exactly as in the top frame. */
async function waitForFrameGuest(id: string) {
    await session.waitFor(`the ${id} frame guest`, async () =>
        session.execute<boolean>(`
            const doc = ${frameDocument(id)}
            return doc?.documentElement?.dataset.vimceratopsGuestReady === "1"
        `),
    )
}

async function focusInFrame(
    id: string,
    innerId = "frame-editor",
    value = "alpha",
    offset = 0,
) {
    await waitForFrame(id, innerId)
    await waitForFrameGuest(id)
    await session.execute(`
        const doc = ${frameDocument(id)}
        const e = doc.getElementById(${JSON.stringify(innerId)})
        if (e.nodeName === 'TEXTAREA') {
            e.value = ${JSON.stringify(value)}
            e.setSelectionRange(${offset}, ${offset})
        } else {
            e.textContent = ${JSON.stringify(value)}
            const selection = doc.getSelection()
            const text = e.firstChild
            selection.setBaseAndExtent(text, ${offset}, text, ${offset})
        }
        e.focus()
        return true
    `)
    await session.press(Key.F8)
    await session.waitForMode("input")
}

const frameText = (id: string, innerId = "frame-editor") =>
    session.execute<string>(`
        const e = ${frameDocument(id)}.getElementById(${JSON.stringify(innerId)})
        return e.nodeName === 'TEXTAREA' ? e.value : e.textContent
    `)

test("x and D edit a textarea in a same-origin frame", async () => {
    await session.config({
        x: "vim.delete_under_caret",
        D: "vim.delete_to_line_end",
    })
    await session.driver.get(pages.url("/"))
    await focusInFrame("frame")
    await session.press("x")
    await session.waitFor(
        "the frame textarea to change",
        async () => (await frameText("frame")) === "lpha",
    )
    expect(await frameText("frame")).toBe("lpha")
    await session.press("D")
    await session.waitFor(
        "the frame line to be emptied",
        async () => (await frameText("frame")) === "",
    )
    expect(await frameText("frame")).toBe("")
    // The top-frame editor was never targeted.
    expect(await session.text("top-editor")).toBe("")
})

test("w moves the caret in a same-origin frame", async () => {
    await session.config({ w: "vim.forward_word" })
    await session.driver.get(pages.url("/"))
    await focusInFrame("frame", "frame-editor", "alpha beta gamma")
    await session.press("w")
    await session.waitFor(
        "the frame caret to reach beta",
        async () =>
            (await session.execute<number>(`
            return ${frameDocument("frame")}.getElementById('frame-editor').selectionStart
        `)) === 6,
    )
})

test("x edits a contenteditable in a same-origin frame", async () => {
    await session.config({ x: "vim.delete_under_caret" })
    await session.driver.get(pages.url("/"))
    await focusInFrame("frame", "frame-rich", "alpha beta")
    await session.press("x")
    await session.waitFor(
        "the frame editor to change",
        async () => (await frameText("frame", "frame-rich")) === "lpha beta",
    )
    expect(await frameText("frame", "frame-rich")).toBe("lpha beta")
})

test("a dynamically inserted srcdoc frame is discovered", async () => {
    await session.config({ x: "vim.delete_under_caret" })
    await session.driver.get(pages.url("/"))
    await session.execute(`
        const frame = document.createElement('iframe')
        frame.id = 'dynamic'
        frame.srcdoc = '<!doctype html><body><textarea id="frame-editor"></textarea></body>'
        document.getElementById('dynamic-slot').append(frame)
        return true
    `)
    await focusInFrame("dynamic")
    await session.press("x")
    await session.waitFor(
        "the dynamic frame to change",
        async () => (await frameText("dynamic")) === "lpha",
    )
})

test("nested same-origin frames target the innermost editor", async () => {
    await session.config({ x: "vim.delete_under_caret" })
    await session.driver.get(pages.url("/"))
    await waitForFrame("nested", "outer-editor")
    await session.waitFor("the inner frame", async () =>
        session.execute<boolean>(`
            const doc = ${frameDocument("nested")}
            return Boolean(doc.getElementById('inner')?.contentDocument
                ?.getElementById('frame-editor'))
        `),
    )
    await session.execute(`
        const outer = ${frameDocument("nested")}
        const inner = outer.getElementById('inner').contentDocument
        const e = inner.getElementById('frame-editor')
        e.value = 'alpha'
        e.setSelectionRange(0, 0)
        e.focus()
        return true
    `)
    await session.waitFor("the inner frame guest", async () =>
        session.execute<boolean>(`
            const doc = ${frameDocument("nested")}
            return doc.getElementById('inner')?.contentDocument?.documentElement
                ?.dataset.vimceratopsGuestReady === "1"
        `),
    )
    await session.press(Key.F8)
    await session.waitForMode("input")
    await session.press("x")
    await session.waitFor(
        "the inner frame textarea to change",
        async () =>
            (await session.execute<string>(`
            const doc = ${frameDocument("nested")}
            return doc.getElementById('inner').contentDocument
                .getElementById('frame-editor').value
        `)) === "lpha",
    )
    // The outer frame's own editor is untouched.
    expect(
        await session.execute<string>(`
        return ${frameDocument("nested")}.getElementById('outer-editor').value
    `),
    ).toBe("outer")
})

test("editing still works after the frame reloads", async () => {
    await session.config({ x: "vim.delete_under_caret" })
    await session.driver.get(pages.url("/"))
    await focusInFrame("frame")
    await session.press("x")
    await session.waitFor(
        "the first deletion",
        async () => (await frameText("frame")) === "lpha",
    )

    // Mark the document that is about to go away. The old document stays
    // "complete" with the editor attached while the reload is in flight, so
    // readyState and the element alone cannot identify the new one; the
    // marker, which the fresh document does not carry, can.
    await session.execute(`
        const doc = ${frameDocument("frame")}
        doc.documentElement.dataset.reloadMarker = "1"
        doc.location.reload()
        return true
    `)
    await session.waitFor("the reloaded frame", async () =>
        session.execute<boolean>(`
            const doc = ${frameDocument("frame")}
            return doc?.readyState === 'complete' &&
                Boolean(doc.getElementById('frame-editor')) &&
                doc.documentElement.dataset.reloadMarker === undefined
        `),
    )
    await focusInFrame("frame")
    await session.press("x")
    // One deletion, not zero and not two: the new document got exactly one
    // set of listeners.
    await session.waitFor(
        "the second deletion",
        async () => (await frameText("frame")) === "lpha",
    )
    expect(await frameText("frame")).toBe("lpha")
})

test("an about:blank frame works once content is written", async () => {
    await session.config({ x: "vim.delete_under_caret" })
    await session.driver.get(pages.url("/"))
    await session.execute(`
        const frame = document.createElement('iframe')
        frame.id = 'blank'
        document.getElementById('dynamic-slot').append(frame)
        frame.contentDocument.body.innerHTML =
            '<textarea id="frame-editor"></textarea>'
        return true
    `)
    await focusInFrame("blank")
    await session.press("x")
    await session.waitFor(
        "the blank frame textarea to change",
        async () => (await frameText("blank")) === "lpha",
    )
})

test("a cross-origin frame is handled by its own content script", async () => {
    await session.config({ x: "vim.delete_under_caret" })
    await session.driver.get(pages.url("/"))
    await session.execute(`
        const frame = document.createElement('iframe')
        frame.id = 'cross'
        frame.src = ${JSON.stringify(crossOrigin.url("/"))}
        document.getElementById('dynamic-slot').append(frame)
        return true
    `)
    const frameElement = await session.driver.findElement(By.id("cross"))
    await session.driver.switchTo().frame(frameElement)
    await session.driver.wait(
        async () =>
            (await session.driver.findElements(By.id("other-editor"))).length >
            0,
        5000,
        "Timed out waiting for the cross-origin frame to load",
    )
    const field = await session.driver.findElement(By.id("other-editor"))
    await field.click()
    await session.driver.wait(
        () =>
            session.driver.executeScript<boolean>(
                'return document.documentElement.dataset.vimceratopsGuestReady === "1"',
            ),
        10000,
        "Timed out waiting for the cross-origin guest",
        25,
    )
    await session.driver.executeScript(`
        const editor = document.getElementById('other-editor')
        editor.value = 'alpha'
        editor.setSelectionRange(0, 0)
        editor.focus()
        return true
    `)
    // The guest's own content script is present in the cross-origin frame:
    // F8 enters its normal mode and x deletes through the engine.
    await session.press(Key.F8)
    await session.press("x")
    await session.waitFor(
        "the cross-origin textarea to be edited by the guest",
        async () =>
            (await session.driver.executeScript<string>(
                "return document.getElementById('other-editor').value",
            )) === "lpha",
    )
    expect(
        await session.driver.executeScript<string>(
            "return document.getElementById('other-editor').value",
        ),
    ).toBe("lpha")
    // The frame that owns the editor also owns its field-mode ring attribute.
    expect(
        await session.driver.executeScript<string | null>(
            "return document.documentElement.dataset.vimceratopsFieldMode ?? null",
        ),
    ).toBe("normal")

    await session.driver.switchTo().defaultContent()
    expect(await session.text("top-editor")).toBe("")
    // The top frame mirrors the active child's mode over the status channel,
    // which is also how Docs' invisible accessibility frame gets a label.
    await session.driver.wait(
        async () =>
            (await session.execute<string | null>(
                "return document.documentElement.dataset.vimceratopsFieldMode ?? null",
            )) === "normal",
        5000,
        "Timed out waiting for the top frame to mirror normal",
    )
    await session.driver.wait(
        async () =>
            (await session.execute<string>(
                'return document.getElementById("vimceratops-mode")?.textContent ?? ""',
            )) === "VIM NORMAL",
        5000,
        "Timed out waiting for the top frame badge",
    )
})
