import { By, Key } from "selenium-webdriver"
import { EditorSession } from "./editor_session"
import { EditorPages } from "./editor_fixture"

jest.setTimeout(35000)

// Settings are read from browser.storage.local by every content script. The
// test page exposes `tri.settings.set`, and afterEach clears both the map
// config and the settings key.

const pages = new EditorPages({
    "/": `<!doctype html>
        <body>
        <textarea id="editor">alpha beta</textarea>
        <input id="plain" value="plain">
        <input id="card" name="cc-number" value="1234">
        <input id="pw" type="password" value="secret">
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

const fieldMode = () =>
    session.execute<string | null>(
        "return document.documentElement.dataset.vimceratopsFieldMode ?? null",
    )

const badge = () =>
    session.execute<{
        display: string
        text: string
        background: string
        left: string
        top: string
        right: string
        bottom: string
    }>(`
        const element = document.getElementById("vimceratops-mode")
        if (!element) return null
        const style = getComputedStyle(element)
        return {
            display: style.display,
            text: element.textContent,
            background: style.backgroundColor,
            left: element.style.left,
            top: element.style.top,
            right: element.style.right,
            bottom: element.style.bottom,
        }
    `)

/** Focus an input/textarea and leave the caret at `offset`. */
async function focusEditor(
    id: string,
    offset = 0,
    value?: string,
): Promise<void> {
    await session.execute(`
        const editor = document.getElementById(${JSON.stringify(id)})
        if (${value === undefined ? "false" : "true"})
            editor.value = ${JSON.stringify(value ?? "")}
        editor.focus()
        if (editor.setSelectionRange) editor.setSelectionRange(${offset}, ${offset})
        return true
    `)
}

test("a denied site leaves the editor and its keys alone", async () => {
    await session.config({ x: "vim.delete_under_caret" })
    await session.settings({
        sites: [{ pattern: "127.0.0.1", enabled: false }],
    })
    await session.open(pages.url("/"))
    await focusEditor("editor", "alpha beta".length)

    await session.press(Key.F8)
    await session.press("x")
    // The key typed normally instead of running the normal-mode delete.
    expect(await session.text("editor")).toBe("alpha betax")
    expect(await fieldMode()).toBeNull()
    expect((await badge())?.display ?? "missing").toBe("none")
})

test("clearing the deny rule re-enables the site", async () => {
    await session.config({ x: "vim.delete_under_caret" })
    await session.settings({ sites: [] })
    await session.open(pages.url("/"))
    await focusEditor("editor", 0)

    await session.press(Key.F8)
    await session.waitForMode("input")
    await session.press("x")
    await session.waitForText("editor", "lpha beta")
    expect(await session.text("editor")).toBe("lpha beta")
})

test("sensitive fields stay off until the opt-in is enabled", async () => {
    await session.config({ x: "vim.delete_under_caret" })

    // Default: the card field is a plain input and x just types.
    await session.open(pages.url("/"))
    await focusEditor("card", 4)
    await session.press(Key.F8)
    await session.press("x")
    expect(await session.text("card")).toBe("1234x")
    expect(await fieldMode()).toBeNull()

    // Opt-in: the same field is now part of the layer.
    await session.settings({ includeSensitiveFields: true })
    await session.open(pages.url("/"))
    await focusEditor("card", 0)
    await session.press(Key.F8)
    await session.waitForMode("input")
    await session.press("x")
    await session.waitForText("card", "234")
    expect(await session.text("card")).toBe("234")

    // Password fields follow the same opt-in.
    await focusEditor("pw", 0)
    await session.press(Key.F8)
    await session.waitForMode("input")
    await session.press("x")
    await session.waitForText("pw", "ecret")
    expect(await session.text("pw")).toBe("ecret")
})

test("a remapped insert escape lets Escape reach the page", async () => {
    await session.config({ x: "vim.delete_under_caret" })
    await session.settings({ insertEscapeKey: "<C-c>" })
    await session.open(pages.url("/"), "editor")
    await session.execute(`
        const editor = document.getElementById("editor")
        editor.value = "alpha beta"
        editor.setSelectionRange(0, 0)
        editor.focus()
        window.__escapeEvents = 0
        document.addEventListener("keydown", event => {
            if (event.key === "Escape") window.__escapeEvents++
        }, true)
        return true
    `)
    await session.press("i")
    await session.waitForMode("insert")

    // Escape is no longer the insert escape key: the page sees it and the
    // guest stays in insert.
    await session.press(Key.ESCAPE)
    await session.waitFor(
        "the page to receive Escape",
        async () =>
            (await session.execute<number>("return window.__escapeEvents")) === 1,
    )
    expect(await fieldMode()).toBe("insert")

    // The configured key leaves insert.
    await session.driver
        .actions()
        .keyDown(Key.CONTROL)
        .sendKeys("c")
        .keyUp(Key.CONTROL)
        .perform()
    await session.waitForMode("input")
    await session.press("x")
    await session.waitForText("editor", "lpha beta")

    // Ctrl-[ remains an alias.
    await session.press("i")
    await session.waitForMode("insert")
    await session.driver
        .actions()
        .keyDown(Key.CONTROL)
        .sendKeys("[")
        .keyUp(Key.CONTROL)
        .perform()
    await session.waitForMode("input")
})

test("badge settings control position and colour", async () => {
    await session.config()
    await session.settings({
        badgePosition: "top-left",
        badgeColours: { normal: "#ff0000" },
    })
    await session.open(pages.url("/"), "editor")

    const painted = await badge()
    expect(painted?.display).toBe("block")
    expect(painted?.text).toBe("VIM NORMAL")
    expect(painted?.background).toBe("rgb(255, 0, 0)")
    expect(painted?.left).toBe("12px")
    expect(painted?.top).toBe("12px")
    expect(painted?.right).toBe("")
    expect(painted?.bottom).toBe("")

    await session.settings({ badgeEnabled: false })
    await session.driver.get(pages.url("/"))
    await session.waitFor("the test config to apply", async () =>
        session.execute<boolean>(
            'return document.documentElement.dataset.vimceratopsTestReady === "1"',
        ),
    )
    await focusEditor("editor", 0)
    await session.press(Key.F8)
    await session.press("x")
    await session.waitForText("editor", "lpha beta")
    expect((await badge())?.display ?? "missing").toBe("none")
    // Hiding the badge does not turn off the theme attribute.
    expect(await fieldMode()).toBe("normal")

    await session.settings({ fieldModeAttribute: false })
    await session.driver.get(pages.url("/"))
    await session.waitFor("the test config to apply", async () =>
        session.execute<boolean>(
            'return document.documentElement.dataset.vimceratopsTestReady === "1"',
        ),
    )
    await focusEditor("editor", 0)
    await session.press(Key.F8)
    await session.press("x")
    await session.waitForText("editor", "lpha beta")
    expect((await badge())?.display ?? "missing").toBe("none")
    expect(await fieldMode()).toBeNull()
})

test("the options page saves settings", async () => {
    await session.driver.get(session.optionsUrl())
    await session.driver.wait(
        async () =>
            (await session.driver.findElements(By.id("site-add"))).length > 0,
        10000,
        "Timed out waiting for the options form",
    )
    expect(
        await session.execute<boolean>(
            'return document.getElementById("save").disabled',
        ),
    ).toBe(true)
    await session.execute(`
        document.getElementById("enabled").checked = false
        document.getElementById("site-pattern").value = "example.com"
        document.getElementById("site-enabled").value = "false"
        document.getElementById("insertEscapeKey").value = "gg"
        document.getElementById("site-add").click()
        return true
    `)
    // The sticky save bar warns about the pending change.
    expect(
        await session.execute<string>(
            'return document.getElementById("status").textContent',
        ),
    ).toBe("Unsaved changes")
    expect(
        await session.execute<boolean>(`
            return document.getElementById("actions").classList.contains("dirty")
                && !document.getElementById("discard").disabled
                && !document.getElementById("save").disabled
                && document.title.includes("unsaved")
        `),
    ).toBe(true)

    await session.execute(
        'document.getElementById("keymaps-example").click(); return true',
    )
    expect(
        await session.execute<string>(
            'return document.getElementById("keymaps").value',
        ),
    ).toContain('"H": "vim.backward_word"')

    await session.execute(
        'document.getElementById("settings").requestSubmit(); return true',
    )
    // A multi-key value is rejected with a field error and nothing is saved.
    expect(
        await session.execute<string>(
            'return document.getElementById("status").textContent',
        ),
    ).toBe("Not saved.")
    expect(
        await session.execute<boolean>(
            'return !document.getElementById("escape-key-error").hidden',
        ),
    ).toBe(true)

    await session.execute(`
        document.getElementById("insertEscapeKey").value = "<C-c>"
        document.getElementById("settings").requestSubmit()
        return true
    `)
    await session.waitFor(
        "the options page to confirm the save",
        async () =>
            (await session.execute<string>(
                'return document.getElementById("status").textContent',
            )) === "Saved.",
    )
    const stored = await session.execute<any>(
        'return browser.storage.local.get("settings").then(result => result.settings)',
    )
    expect(stored.enabled).toBe(false)
    expect(stored.sites).toEqual([{ pattern: "example.com", enabled: false }])
    expect(stored.keymaps.normal.H).toBe("vim.backward_word")
    expect(stored.keymaps.normal["%"]).toBe("")
    expect(stored.insertEscapeKey).toBe("<C-c>")
    expect(
        await session.execute<boolean>(
            'return document.getElementById("discard").disabled',
        ),
    ).toBe(true)
    expect(
        await session.execute<boolean>(
            'return document.getElementById("save").disabled',
        ),
    ).toBe(true)
})

test("discard changes restores the saved values", async () => {
    await session.driver.get(session.optionsUrl())
    await session.driver.wait(
        async () =>
            (await session.driver.findElements(By.id("site-add"))).length > 0,
        10000,
        "Timed out waiting for the options form",
    )
    await session.execute(`
        document.getElementById("enabled").click()
        document.getElementById("site-pattern").value = "example.com"
        document.getElementById("site-add").click()
        return true
    `)
    expect(
        await session.execute<boolean>(
            'return document.getElementById("discard").disabled',
        ),
    ).toBe(false)
    expect(
        await session.execute<boolean>(
            'return document.getElementById("save").disabled',
        ),
    ).toBe(false)

    await session.execute(
        'document.getElementById("discard").click(); return true',
    )
    expect(
        await session.execute<string>(
            'return document.getElementById("status").textContent',
        ),
    ).toBe("Changes discarded.")
    expect(
        await session.execute<boolean>(`
            return document.getElementById("enabled").checked
                && document.querySelectorAll("#site-list li code").length === 0
                && document.getElementById("discard").disabled
                && document.getElementById("save").disabled
                && !document.title.includes("unsaved")
        `),
    ).toBe(true)
})
