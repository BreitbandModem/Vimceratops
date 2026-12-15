/** A suite-scoped browser session for the local editor e2e tests.
 *
 * Starting Firefox and installing the add-on costs ~2.5s; running a test body
 * in an existing session costs ~0.3s. Every suite therefore starts one
 * session and resets the config and the page between tests instead of calling
 * getDriver() per test.
 */
import { By, Key } from "selenium-webdriver"
import { Driver } from "selenium-webdriver/firefox"
import { getDriver, quitAllDrivers, waitForGuestReady } from "./utils"
import { setEditorConfig } from "./editor_fixture"

/** The copied POC suite names field modes in Tridactyl's vocabulary; the
 * standalone extension publishes its own mode names on the document. */
export const FIELD_MODE_NAMES: Record<string, string> = {
    input: "normal",
    editorvisual: "visual",
    editorvisualline: "visualline",
    editoroperator: "operator",
    editorchar: "char",
}

export class EditorSession {
    private constructor(
        public readonly driver: Driver,
        private extensionUrl: string,
        private handle: string,
    ) {}

    /** Start a browser, install the add-on, and keep the extension tab. */
    static async start(): Promise<EditorSession> {
        const driver = await getDriver()
        const extensionUrl = await driver.getCurrentUrl()
        const handle = await driver.getWindowHandle()
        return new EditorSession(driver, extensionUrl, handle)
    }

    /** Return to the extension page with default config. Runs before every
     * test so a failure in one test cannot leak bindings or modes into the
     * next one. */
    async reset(): Promise<void> {
        try {
            await this.driver.switchTo().defaultContent()
        } catch (_) {
            // No frame context to leave.
        }
        const handles = await this.driver.getAllWindowHandles()
        for (const handle of handles) {
            if (handle === this.handle) continue
            try {
                await this.driver.switchTo().window(handle)
                await this.driver.close()
            } catch (_) {
                // The tab was already closed by the test.
            }
        }
        try {
            await this.driver.switchTo().window(this.handle)
        } catch (_) {
            // The session tab was closed: open a replacement.
            await this.driver.switchTo().newWindow("tab")
            this.handle = await this.driver.getWindowHandle()
        }
        await this.driver.get(this.extensionUrl)
        // The content script re-runs after navigation; wait for its API
        // before resetting config.
        await this.driver.wait(
            () => this.driver.executeScript<boolean>("return Boolean(window.tri)"),
            10000,
            "Timed out waiting for window.tri on the extension page",
        )
        // clear("config") resets user bindings and leaves defaults in place;
        // clear("local") would also remove extension state we still need.
        await this.driver.executeScript(
            'return tri.config.clear("config")',
        )
    }

    /** Bind input-mode maps and set config keys on the extension page. */
    async config(
        maps: Record<string, string> = {},
        config: Record<string, string> = {},
    ): Promise<void> {
        await setEditorConfig(this.driver, maps, config)
    }

    /** The extension's options page URL. */
    optionsUrl(): string {
        return this.extensionUrl.replace(/[^/]*$/, "options.html")
    }

    /** Merge a guest-settings patch into `browser.storage.local` through the
     * test page. Call before `open()` so the content script boots with it. */
    async settings(patch: Record<string, unknown>): Promise<void> {
        const previous = await this.driver.getCurrentUrl().catch(() => null)
        await this.driver.get(this.extensionUrl)
        await this.driver.wait(
            () =>
                this.driver.executeScript<boolean>(
                    "return Boolean(window.tri && window.tri.settings)",
                ),
            10000,
            "Timed out waiting for tri.settings on the extension page",
        )
        await this.driver.executeScript(
            `return tri.settings.set(${JSON.stringify(patch)})`,
        )
        if (previous) await this.driver.get(previous)
    }

    /** Navigate to a page, optionally focus an editor, and enter input mode
     * with the test-only F8 binding. Without an editor id there is no field
     * to report input mode for, so only the page load is awaited. */
    async open(url: string, id?: string): Promise<void> {
        await this.driver.get(url)
        await this.waitForReady()
        if (id) {
            await this.driver.findElement(By.id(id)).click()
            await this.press(Key.F8)
            await this.waitForMode("input")
        } else {
            await this.press(Key.F8)
        }
    }

    /** Wait for an arbitrary page state. Use this instead of a sleep. */
    async waitFor(
        description: string,
        predicate: () => Promise<boolean>,
        timeout = 5000,
        pollMs = 25,
    ): Promise<void> {
        await this.driver.wait(
            predicate,
            timeout,
            `Timed out waiting for ${description}`,
            pollMs,
        )
    }

    /** Send one or more keys/chords in a single WebDriver action. An F8
     * waits for the guest first: it is a test-config imap, and a key that
     * arrives while the content script is still booting is lost. */
    async press(...keys: string[]): Promise<void> {
        if (keys.includes(Key.F8)) await this.waitForReady()
        await this.driver.actions().sendKeys(...keys).perform()
    }

    /** Send keys with a short pause between them, in one action chain. Use
     * for multi-key sequences such as `>>` where the prefix must be parsed
     * before the next key arrives. */
    async pressWithPause(keys: string[], pauseMs = 80): Promise<void> {
        if (keys.includes(Key.F8)) await this.waitForReady()
        const actions = this.driver.actions()
        keys.forEach((key, index) => {
            if (index) actions.pause(pauseMs)
            actions.sendKeys(key)
        })
        await actions.perform()
    }

    /** Focus an editor and enter input mode without navigating. */
    async focus(id: string): Promise<void> {
        await this.waitForReady()
        await this.driver.findElement(By.id(id)).click()
        await this.press(Key.F8)
        await this.waitForMode("input")
    }

    /** Wait until the guest content script has loaded its settings and the
     * test config. Both land asynchronously after document_start; a key sent
     * before then (F8 in particular) is silently dropped by `activate()`. */
    async waitForReady(timeout = 10000): Promise<void> {
        await waitForGuestReady(this.driver, timeout)
    }

    /** Wait until the mode indicator reports `mode`. This is the
     * deterministic replacement for sleeps after a mode-changing key.
     * The budget is generous because the full matrix runs up to nine
     * headless Firefoxes at once and a frame reload can legitimately
     * take seconds to re-inject the content script under that load. */
    async waitForMode(mode: string, timeout = 15000, pollMs = 25): Promise<void> {
        const expected = FIELD_MODE_NAMES[mode] ?? mode
        await this.driver.wait(
            () =>
                this.driver.executeScript<boolean>(
                    `return document.documentElement.dataset.vimceratopsFieldMode === ${JSON.stringify(expected)}`,
                ),
            timeout,
            `Timed out waiting for editor mode ${expected}`,
            pollMs,
        )
    }

    /** Wait until an editor's value/text equals `expected`. */
    async waitForText(
        id: string,
        expected: string,
        timeout = 5000,
        pollMs = 25,
    ): Promise<void> {
        await this.driver.wait(
            async () => (await this.text(id)) === expected,
            timeout,
            `Timed out waiting for #${id} to become ${JSON.stringify(expected)}`,
            pollMs,
        )
    }

    /** The value of an input/textarea or the textContent of a rich editor. */
    text(id: string): Promise<string> {
        return this.driver.executeScript<string>(`
            const editor = document.getElementById(${JSON.stringify(id)})
            if (!editor) return null
            return editor instanceof HTMLInputElement || editor instanceof HTMLTextAreaElement
                ? editor.value
                : editor.textContent
        `)
    }

    /** The innerHTML of an editor. */
    html(id: string): Promise<string> {
        return this.driver.executeScript<string>(
            `return document.getElementById(${JSON.stringify(id)}).innerHTML`,
        )
    }

    /** The textContent of every element matching `selector` inside `id`. */
    texts(id: string, selector: string): Promise<string[]> {
        return this.driver.executeScript<string[]>(`
            return [...document.getElementById(${JSON.stringify(id)}).querySelectorAll(${JSON.stringify(selector)})]
                .map(element => element.textContent)
        `)
    }

    /** The selection in an input/textarea or rich editor, in a shape that is
     * cheap to assert from a test. */
    selection(id: string): Promise<{
        start?: number
        end?: number
        direction?: string
        anchorText?: string | null
        anchorOffset?: number
        focusText?: string | null
        focusOffset?: number
        text?: string
    }> {
        return this.driver.executeScript(`
            const editor = document.getElementById(${JSON.stringify(id)})
            if (editor instanceof HTMLInputElement || editor instanceof HTMLTextAreaElement)
                return {
                    start: editor.selectionStart,
                    end: editor.selectionEnd,
                    direction: editor.selectionDirection,
                }
            const selection = document.getSelection()
            const textOf = node => node ? (node.nodeType === 3 ? node.textContent : node.textContent) : null
            return {
                anchorText: textOf(selection.anchorNode),
                anchorOffset: selection.anchorOffset,
                focusText: textOf(selection.focusNode),
                focusOffset: selection.focusOffset,
                text: selection.toString(),
            }
        `)
    }

    /** Run a page-world script, for suite-specific fixtures. */
    execute<T>(script: string): Promise<T> {
        return this.driver.executeScript<T>(script)
    }

    /** Quit the browser. */
    async stop(): Promise<void> {
        await quitAllDrivers()
    }
}
