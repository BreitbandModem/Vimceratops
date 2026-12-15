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
    "/keycast": `<!doctype html>
        <body>
        <textarea id="editor" rows="8" style="width: 420px">alpha beta</textarea>
        </body>`,
    "/frame": `<!doctype html>
        <body>
        <iframe id="frame" src="/inside" style="width: 520px; height: 240px; border: 1px solid #ccc"></iframe>
        </body>`,
    "/inside": `<!doctype html>
        <body style="margin: 8px">
        <textarea id="editor" rows="7" style="width: 420px">alpha beta</textarea>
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
        computedLeft: string
        computedTop: string
        className: string
        opacity: string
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
            computedLeft: style.left,
            computedTop: style.top,
            className: element.className,
            opacity: element.style.opacity,
        }
    `)

const keycast = () =>
    session.execute<{
        display: string
        keys: string[]
        action: string
        rect: { left: number; top: number; right: number; bottom: number }
        editor: { left: number; top: number; right: number; bottom: number }
    } | null>(`
        const element = document.getElementById("vimceratops-keycast")
        const editor = document.getElementById("editor")
        if (!element) return null
        const hover = element.getBoundingClientRect()
        const field = editor ? editor.getBoundingClientRect() : null
        return {
            display: getComputedStyle(element).display,
            keys: [...element.querySelectorAll(".vimceratops-keycast-key")].map(key => key.textContent),
            action: element.querySelector(".vimceratops-keycast-action")?.textContent ?? "",
            rect: { left: hover.left, top: hover.top, right: hover.right, bottom: hover.bottom },
            editor: field && { left: field.left, top: field.top, right: field.right, bottom: field.bottom },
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
    expect(painted?.computedLeft).toBe("2px")
    expect(painted?.computedTop).toBe("2px")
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
})

test("custom CSS and badge classes apply to the live badge", async () => {
    const css =
        ":root { --vimceratops-badge-inset: 16px; --vimceratops-badge-line-height: 30px; }\n" +
        "#vimceratops-mode.vimceratops-badge { border-radius: 17px !important; }"
    await session.config({ x: "vim.delete_under_caret" })
    await session.settings({
        badgeEnabled: true,
        badgeColours: { normal: "#ff0000" },
        customCss: css,
    })
    await session.open(pages.url("/"), "editor")

    const painted = await badge()
    expect(painted?.className).toContain("vimceratops-badge")
    expect(painted?.className).toContain("vimceratops-mode-normal")
    expect(
        await session.execute<string>(
            'return getComputedStyle(document.getElementById("vimceratops-mode")).borderTopLeftRadius',
        ),
    ).toBe("17px")
    const spacing = await session.execute<{
        right: string
        bottom: string
        lineHeight: string
    }>(`
        const style = getComputedStyle(document.getElementById("vimceratops-mode"))
        return { right: style.right, bottom: style.bottom, lineHeight: style.lineHeight }
    `)
    expect(spacing.right).toBe("16px")
    expect(spacing.bottom).toBe("16px")
    expect(spacing.lineHeight).toBe("30px")
    expect(
        await session.execute<string | null>(
            'return document.getElementById("vimceratops-user-style")?.textContent ?? null',
        ),
    ).toBe(css)
    expect(
        await session.execute<string>(
            'return document.documentElement.style.getPropertyValue("--vimceratops-mode-colour")',
        ),
    ).toBe("#ff0000")

    await session.settings({ customCss: "" })
    expect(
        await session.execute<boolean>(
            'return Boolean(document.getElementById("vimceratops-user-style"))',
        ),
    ).toBe(false)
})

test("the badge hides while hovered", async () => {
    await session.config({ x: "vim.delete_under_caret" })
    await session.settings({
        badgeEnabled: true,
        customCss: "",
    })
    await session.open(pages.url("/"), "editor")

    const element = await session.driver.findElement(By.id("vimceratops-mode"))
    await session.driver.actions().move({ origin: element }).perform()
    await session.waitFor(
        "the badge to hide on hover",
        async () => (await badge())?.opacity === "0",
    )

    await session.driver.actions().move({ x: 2, y: 2 }).perform()
    await session.waitFor(
        "the badge to reappear after hover",
        async () => (await badge())?.opacity === "",
    )
})

test("the keycast shows keys and actions outside insert mode", async () => {
    await session.config({ x: "vim.delete_under_caret" })
    await session.settings({ keycastEnabled: true })
    await session.open(pages.url("/keycast"), "editor")

    // The HUD is created lazily on the first non-insert key.
    expect((await keycast())?.display ?? "none").toBe("none")
    await session.press("x")
    await session.waitFor("the keycast to show the key", async () => {
        const state = await keycast()
        return state?.display === "flex" && state.keys.join("") === "x"
    })
    const shown = await keycast()
    expect(shown).not.toBeNull()
    if (!shown) return
    expect(shown.action).toBe("delete character")
    // The field is tall enough for the HUD to sit inside its corner.
    expect(shown.rect.left).toBeGreaterThanOrEqual(shown.editor.left - 1)
    expect(shown.rect.top).toBeGreaterThanOrEqual(shown.editor.top - 1)
    expect(shown.rect.right).toBeLessThanOrEqual(shown.editor.right + 1)
    expect(shown.rect.bottom).toBeLessThanOrEqual(shown.editor.bottom + 1)

    await session.pressWithPause(["d", "d"])
    await session.waitFor(
        "the keycast to label the operator",
        async () => (await keycast())?.action === "delete line",
    )

    await session.press("i")
    await session.waitForMode("insert")
    await session.waitFor(
        "the keycast to hide in insert mode",
        async () => (await keycast())?.display === "none",
    )
})

test("the keycast lingers for actions that enter insert mode", async () => {
    await session.config()
    await session.settings({ keycastEnabled: true })
    await session.open(pages.url("/keycast"), "editor")

    await session.press("C")
    await session.waitForMode("insert")
    await session.waitFor(
        "the keycast to stay visible after entering insert",
        async () => (await keycast())?.display === "flex",
    )
    const shown = await keycast()
    expect(shown?.keys.join("")).toBe("C")
    expect(shown?.action).toBe("delete to line end")

    await session.waitFor(
        "the keycast to decay normally",
        async () => (await keycast())?.display === "none",
        4000,
    )
})

test("the keycast follows an editor inside a frame", async () => {
    await session.config({ x: "vim.delete_under_caret" })
    await session.settings({ keycastEnabled: true })
    await session.driver.get(pages.url("/frame"))
    await session.waitFor("the test config to apply", async () =>
        session.execute<boolean>(
            'return document.documentElement.dataset.vimceratopsTestReady === "1"',
        ),
    )

    await session.driver.switchTo().frame(
        await session.driver.findElement(By.id("frame")),
    )
    await session.driver.findElement(By.id("editor")).click()
    await session.press(Key.F8)
    await session.waitForMode("input")
    await session.press("x")

    await session.driver.switchTo().defaultContent()
    await session.waitFor(
        "the top frame to receive the keycast",
        async () => (await keycast())?.display === "flex",
    )
    const shown = await keycast()
    expect(shown?.keys.join("")).toBe("x")
    expect(shown?.action).toBe("delete character")

    const frame = await session.execute<{
        left: number
        top: number
        right: number
        bottom: number
    }>(`
        const rect = document.getElementById("frame").getBoundingClientRect()
        return { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom }
    `)
    expect(shown?.rect.left).toBeGreaterThanOrEqual(frame.left - 1)
    expect(shown?.rect.top).toBeGreaterThanOrEqual(frame.top - 1)
    expect(shown?.rect.right).toBeLessThanOrEqual(frame.right + 1)
    expect(shown?.rect.bottom).toBeLessThanOrEqual(frame.bottom + 1)

    await session.driver.switchTo().frame(
        await session.driver.findElement(By.id("frame")),
    )
    await session.press("i")
    await session.waitForMode("insert")
    await session.driver.switchTo().defaultContent()
    await session.waitFor(
        "the keycast to hide when the frame enters insert mode",
        async () => (await keycast())?.display === "none",
    )
})

test("the badge master switch beats custom CSS", async () => {
    await session.config({ x: "vim.delete_under_caret" })
    await session.settings({
        badgeEnabled: false,
        customCss: "#vimceratops-mode { display: block !important; }",
    })
    await session.open(pages.url("/"), "editor")

    expect((await badge())?.display).toBe("none")
})

test("saved settings reach an open tab without a reload", async () => {
    await session.config()
    await session.settings({
        badgeEnabled: true,
        ringEnabled: true,
        badgeColours: { normal: "#00ff00" },
        customCss: "",
    })
    await session.open(pages.url("/"), "editor")
    expect((await badge())?.background).toBe("rgb(0, 255, 0)")
    const editorHandle = await session.driver.getWindowHandle()

    await session.driver.switchTo().newWindow("tab")
    await session.driver.get(session.optionsUrl())
    await session.driver.wait(
        async () =>
            (await session.driver.findElements(By.id("colour-normal"))).length >
            0,
        10000,
        "Timed out waiting for the options form",
    )
    await session.execute(`
        const input = document.getElementById("colour-normal")
        input.value = "#ff0000"
        input.dispatchEvent(new Event("input", { bubbles: true }))
        document.getElementById("settings").requestSubmit()
        return true
    `)
    await session.waitFor(
        "the options page to save",
        async () =>
            (await session.execute<string>(
                'return document.getElementById("status").textContent',
            )) === "Saved.",
    )

    await session.driver.switchTo().window(editorHandle)
    await session.waitFor(
        "the open tab to receive the saved colour",
        async () => (await badge())?.background === "rgb(255, 0, 0)",
    )
})

test("the built-in ring follows the ring setting and publishes the hook", async () => {
    await session.config()
    await session.settings({
        ringEnabled: false,
        customCss: "",
    })
    await session.open(pages.url("/"), "editor")
    expect(
        await session.execute<boolean>(
            'return Boolean(document.getElementById("vimceratops-ring-style"))',
        ),
    ).toBe(false)
    expect(await fieldMode()).toBe("normal")

    await session.settings({ ringEnabled: true })
    await session.open(pages.url("/"), "editor")
    expect(
        await session.execute<boolean>(
            'return Boolean(document.getElementById("vimceratops-ring-style"))',
        ),
    ).toBe(true)
    expect(await fieldMode()).toBe("normal")
    expect(
        await session.execute<string>(
            'return getComputedStyle(document.getElementById("editor")).outlineStyle',
        ),
    ).toBe("solid")
})

test("the options page CSS and keymap editors run the real Vim layer", async () => {
    await session.settings({
        enabled: true,
        defaultEnabled: true,
        insertEscapeKey: "Escape",
        ringEnabled: true,
        customCss: "",
        keymaps: {},
    })
    await session.driver.get(session.optionsUrl())
    await session.driver.wait(
        async () =>
            (await session.driver.findElements(By.id("customCss"))).length > 0,
        10000,
        "Timed out waiting for the options form",
    )
    expect(
        await session.execute<boolean>(`
            return document.getElementById("customCss").hasAttribute("data-vimceratops-editor")
                && document.getElementById("keymaps").hasAttribute("data-vimceratops-editor")
        `),
    ).toBe(true)

    // Unmarked form inputs keep their normal keyboard behaviour.
    await session.driver.executeScript(
        'document.getElementById("site-pattern").focus(); return true',
    )
    expect(await fieldMode()).toBeNull()
    await session.press("x")
    expect(
        await session.execute<string>(
            'return document.getElementById("site-pattern").value',
        ),
    ).toBe("x")

    // The custom CSS textarea is a real editor.
    await session.driver.executeScript(`
        const editor = document.getElementById("customCss")
        editor.value = "alpha beta"
        editor.focus()
        editor.setSelectionRange(0, 0)
        return true
    `)
    await session.waitFor(
        "the options editor to enter insert mode",
        async () => (await fieldMode()) === "insert",
    )
    await session.press(Key.ESCAPE)
    await session.waitForMode("normal")
    await session.press("x")
    await session.waitForText("customCss", "lpha beta")
    expect(
        await session.execute<boolean>(
            'return Boolean(document.getElementById("vimceratops-mode"))',
        ),
    ).toBe(true)

    await session.driver.executeScript(
        'document.getElementById("discard").click(); return true',
    )
})

test("the playground runs the real editor with unsaved CSS", async () => {
    // The playground must run even when the global switch is off.
    await session.settings({
        enabled: false,
        defaultEnabled: false,
        badgeEnabled: true,
        customCss: "",
    })
    await session.driver.get(session.optionsUrl())
    await session.driver.wait(
        async () =>
            (await session.driver.findElements(By.id("playground"))).length > 0,
        10000,
        "Timed out waiting for the playground iframe",
    )

    await session.driver.switchTo().frame(
        await session.driver.findElement(By.id("playground")),
    )
    await session.driver.wait(
        async () =>
            (
                await session.driver.findElements(By.id("playground-editor"))
            ).length > 0,
        10000,
        "Timed out waiting for the playground editor",
    )

    await session.driver.findElement(By.id("playground-editor")).click()
    await session.execute(`
        const editor = document.getElementById("playground-editor")
        editor.focus()
        editor.value = "alpha beta"
        editor.setSelectionRange(0, 0)
        return true
    `)
    await session.press(Key.ESCAPE)
    await session.waitForMode("normal")
    await session.press("x")
    await session.waitForText("playground-editor", "lpha beta")
    expect(
        await session.execute<string>(
            'return document.getElementById("vimceratops-mode").className',
        ),
    ).toContain("vimceratops-badge")

    // The commandline is local to the playground, not posted to the parent.
    await session.press("/")
    await session.waitFor(
        "the playground commandline",
        async () =>
            await session.execute<boolean>(
                'return getComputedStyle(document.getElementById("vimceratops-commandline")).display !== "none"',
            ),
    )
    await session.press(Key.ESCAPE)

    // Unsaved CSS in the parent must reach the embedded real engine.
    await session.driver.switchTo().defaultContent()
    const css = "#vimceratops-mode.vimceratops-badge { border-radius: 21px !important; }"
    await session.execute(`
        const input = document.getElementById("customCss")
        input.value = ${JSON.stringify(css)}
        input.dispatchEvent(new Event("input", { bubbles: true }))
        return true
    `)
    await session.driver.switchTo().frame(
        await session.driver.findElement(By.id("playground")),
    )
    await session.waitFor(
        "the playground stylesheet",
        async () =>
            (await session.execute<string | null>(
                'return document.getElementById("vimceratops-user-style")?.textContent ?? null',
            )) === css,
    )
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
    // Typing a draft site rule is not a saved edit until Add rule is clicked.
    await session.execute(`
        document.getElementById("site-pattern").value = "draft.example"
        document.getElementById("site-pattern").dispatchEvent(
            new Event("input", { bubbles: true }),
        )
        document.getElementById("site-enabled").value = "false"
        document.getElementById("site-enabled").dispatchEvent(
            new Event("change", { bubbles: true }),
        )
        return true
    `)
    expect(
        await session.execute<boolean>(`
            return document.getElementById("save").disabled
                && document.getElementById("discard").disabled
                && document.getElementById("status").textContent === ""
                && !document.title.includes("unsaved")
        `),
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

    expect(
        await session.execute<string>(
            'return document.getElementById("keymaps-example").textContent',
        ),
    ).toContain('"H": "vim.backward_word"')
    await session.execute(`
        document.getElementById("keymaps").value = JSON.stringify({
            normal: {
                H: "vim.backward_word",
                L: "vim.forward_word",
                "%": "",
            },
            visual: {
                H: "vim.visual_backward_word",
                L: "vim.visual_forward_word",
            },
        }, null, 2)
        document.getElementById("keymaps").dispatchEvent(
            new Event("input", { bubbles: true }),
        )
        return true
    `)

    // A section reset only touches that section's controls.
    await session.execute(`
        const colour = document.getElementById("colour-normal")
        colour.value = "#ff0000"
        colour.dispatchEvent(new Event("input", { bubbles: true }))
        document.querySelector('[data-reset="appearance"]').click()
        return true
    `)
    expect(
        await session.execute<string>(
            'return document.getElementById("colour-normal").value',
        ),
    ).toBe("#1e66f5")
    // The chip repaints through its input listener, keeping its badge label.
    expect(
        await session.execute<string>(
            'return document.getElementById("colour-normal").nextElementSibling?.textContent ?? ""',
        ),
    ).toContain("VIM NORMAL")
    expect(
        await session.execute<boolean>(
            'return document.getElementById("enabled").checked',
        ),
    ).toBe(false)
    // Appearance reset also returns the keycast toggle to its off default.
    expect(
        await session.execute<boolean>(
            'return document.getElementById("keycastEnabled").checked',
        ),
    ).toBe(false)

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
        document.getElementById("keycastEnabled").checked = true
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
    expect(stored.keycastEnabled).toBe(true)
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
