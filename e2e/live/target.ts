/** The live-site implementation of MatrixTarget.
 *
 * Reads and caret placements go through the injected `window.__vimLive` DOM
 * probe. Fixture reset drives the site's real UI: the extension is disabled
 * for a moment so native keys type the canonical document without being
 * parsed as Vim commands. */
import { By, Key } from "selenium-webdriver"
import { FIELD_MODE_NAMES } from "../editor_session"
import type { MatrixRange, MatrixTarget } from "../matrix"
import type { LiveBrowser } from "./session"
import type { LiveSiteProfile } from "./profile"

const sleep = (ms: number): Promise<void> =>
    new Promise(resolve => setTimeout(resolve, ms))

/** Human-readable names for Selenium's private-use-area key constants. */
const KEY_NAMES: Record<string, string> = {}
for (const [name, value] of Object.entries(Key)) {
    if (
        typeof value === "string" && value.length === 1 &&
        value.charCodeAt(0) >= 0xe000 && !KEY_NAMES[value]
    ) {
        KEY_NAMES[value] = `<${name}>`
    }
}
const showKeys = (keys: string[]): string[] =>
    keys.map(key => KEY_NAMES[key] ?? key)

export interface LiveAction {
    /** Milliseconds since the case started. */
    t: number
    action: string
    detail?: Record<string, unknown>
}

export class LiveTarget implements MatrixTarget {
    readonly id: string
    readonly editor: string
    readonly settleMs: number
    readonly caretWaitMs: number
    private readonly timeoutMs: number
    private caseStart = Date.now()
    private actions: LiveAction[] = []

    constructor(
        private readonly browser: LiveBrowser,
        private readonly profile: LiveSiteProfile,
    ) {
        this.id = profile.id
        this.editor = profile.focus
        this.settleMs = profile.settleMs ?? 0
        this.caretWaitMs = profile.caretWaitMs ?? 1500
        this.timeoutMs = profile.timeoutMs ?? 8000
    }

    private get driver() {
        return this.browser.driver
    }

    /** Start a fresh action timeline for one matrix case. */
    startCase(caseId: string): void {
        this.caseStart = Date.now()
        this.actions = [{ t: 0, action: "case", detail: { id: caseId } }]
    }

    private record(action: string, detail?: Record<string, unknown>): void {
        if (this.actions.length >= 2000) return
        const entry: LiveAction = {
            t: Date.now() - this.caseStart,
            action,
        }
        if (detail !== undefined) entry.detail = detail
        this.actions.push(entry)
    }

    actionLog(): LiveAction[] {
        return this.actions.slice()
    }

    /** Inject the profile probe into the logged-in tab. */
    async attach(): Promise<void> {
        await this.browser.switchToSite()
        await this.execute<boolean>(this.profile.probe)
        await this.waitFor(
            "live probe to become ready",
            async () =>
                await this.execute<boolean>(
                    "return Boolean(window.__vimLive && window.__vimLive.ready)",
                ),
        )
    }

    private execute<T>(script: string): Promise<T> {
        return this.driver.executeScript<T>(script)
    }

    private probe<T>(method: string, ...args: unknown[]): Promise<T> {
        const values = args.map(value => JSON.stringify(value)).join(", ")
        return this.execute<T>(`
            return (() => {
                const probe = window.__vimLive
                if (!probe || typeof probe.${method} !== "function")
                    throw new Error("live probe is missing ${method}")
                return probe.${method}(${values})
            })()
        `)
    }

    async press(...keys: string[]): Promise<void> {
        this.record("press", { keys: showKeys(keys) })
        if (keys.includes(Key.F8)) await this.waitGuestReady()
        await this.driver.actions().sendKeys(...keys).perform()
    }

    async pressWithPause(keys: string[], pauseMs = 80): Promise<void> {
        this.record("pressWithPause", { keys: showKeys(keys), pauseMs })
        if (keys.includes(Key.F8)) await this.waitGuestReady()
        const actions = this.driver.actions()
        keys.forEach((key, index) => {
            if (index) actions.pause(pauseMs)
            actions.sendKeys(key)
        })
        await actions.perform()
    }

    async pressControl(key: string): Promise<void> {
        this.record("pressControl", { key: showKeys([key])[0] })
        await this.driver.actions()
            .keyDown(Key.CONTROL)
            .sendKeys(key)
            .keyUp(Key.CONTROL)
            .perform()
    }

    async waitFor(
        description: string,
        predicate: () => Promise<boolean>,
        timeout = this.timeoutMs,
        pollMs = 25,
    ): Promise<void> {
        const started = Date.now()
        try {
            await this.driver.wait(
                async () => predicate(),
                timeout,
                `Timed out waiting for ${description}`,
                pollMs,
            )
            this.record("waitFor.ok", {
                description,
                elapsedMs: Date.now() - started,
            })
        } catch (error) {
            this.record("waitFor.failed", {
                description,
                timeout,
                elapsedMs: Date.now() - started,
            })
            throw error
        }
    }

    async waitForMode(
        mode: string,
        timeout = 30000,
        pollMs = 25,
    ): Promise<void> {
        const expected = FIELD_MODE_NAMES[mode] ?? mode
        const started = Date.now()
        try {
            await this.driver.wait(
                () =>
                    this.execute<boolean>(
                        `return document.documentElement.dataset.vimceratopsFieldMode === ${
                            JSON.stringify(expected)
                        }`,
                    ),
                timeout,
                `Timed out waiting for editor mode ${expected}`,
                pollMs,
            )
        } catch (error) {
            this.record("waitForMode.failed", {
                mode: expected,
                timeout,
                elapsedMs: Date.now() - started,
            })
            throw error
        }
        this.record("waitForMode.ok", {
            mode: expected,
            elapsedMs: Date.now() - started,
        })
        if (this.settleMs) await sleep(this.settleMs)
    }

    async focusEditor(): Promise<void> {
        await this.browser.switchToSite()
        const candidates = await this.driver.findElements(
            By.css(this.profile.focus),
        )
        for (let index = 0; index < candidates.length; index++) {
            const element = candidates[index]
            try {
                const rect = await element.getRect()
                if (rect.width < 2 || rect.height < 2) continue
                if (!(await element.isDisplayed().catch(() => false))) continue
                await element.click()
                this.record("focusEditor", {
                    candidate: index,
                    candidates: candidates.length,
                })
                return
            } catch (_) {
                // A virtualized/zero-size match cannot be clicked; try the next.
            }
        }
        this.record("focusEditor.failed", { candidates: candidates.length })
        throw new Error(
            `no visible editor element matched ${
                JSON.stringify(this.profile.focus)
            }`,
        )
    }

    /** Notion renders no editable body block on an empty page; Enter at the
     * end of the page title creates the first paragraph without changing the
     * title text. */
    private async ensureBodyBlock(): Promise<boolean> {
        if (await this.probe<number>("blockCount") > 0) return true
        if (!this.profile.title) return false
        const titles = await this.driver.findElements(
            By.css(this.profile.title),
        )
        let titleElement: Awaited<typeof titles[number]> | null = null
        for (const title of titles) {
            try {
                if (!(await title.isDisplayed().catch(() => false))) continue
                await title.click()
                titleElement = title
                break
            } catch (_) {
                // Try another title match.
            }
        }
        if (!titleElement) return false
        this.record("ensureBodyBlock", { clicked: true })
        await sleep(60)
        // Element-targeted keys keep the event on the title leaf; sending
        // through the active element can target Notion's outer wrapper.
        await titleElement.sendKeys(Key.END, Key.ENTER).catch(() => undefined)
        if (await this.waitFor(
            "a body block to open",
            async () => (await this.probe<number>("blockCount")) > 0,
            3000,
        ).then(() => true).catch(() => false)) return true

        // Retry via the title's Enter once, then try clicking the empty page
        // body area (Notion's empty page renders a zero-height placeholder
        // block but clickable page-content padding below the title).
        this.record("ensureBodyBlock.retry")
        try {
            await titleElement.click()
            await sleep(80)
            await titleElement.sendKeys(Key.ENTER)
        } catch (_) {
            // Fall through to the page-body click.
        }
        if (await this.waitFor(
            "a body block after title retry",
            async () => (await this.probe<number>("blockCount")) > 0,
            2500,
        ).then(() => true).catch(() => false)) return true

        const pageContent = await this.driver.findElements(
            By.css(".notion-page-content"),
        )
        for (const content of pageContent) {
            try {
                if (!(await content.isDisplayed().catch(() => false))) continue
                await content.click()
                await sleep(200)
                if (await this.probe<number>("blockCount") > 0) {
                    // Let Notion finish creating the block before the reset
                    // types into it; the very first edit otherwise races the
                    // editor's initial state.
                    await sleep(400)
                    return true
                }
                await this.driver.actions().sendKeys(Key.ENTER).perform()
                if (await this.waitFor(
                    "a body block after page click",
                    async () => (await this.probe<number>("blockCount")) > 0,
                    3000,
                ).then(() => true).catch(() => false)) {
                    await sleep(400)
                    return true
                }
            } catch (_) {
                // Try another page-content match.
            }
        }
        return false
    }

    async enterInput(): Promise<void> {
        this.record("enterInput")
        await this.browser.switchToSite()
        await this.focusEditor()
        await this.enterInputFromFocusedEditor()
    }

    /** Put the guest into the matrix's input mode without clicking the
     * editor again (the fixture reset already left the caret focused). */
    private async enterInputFromFocusedEditor(): Promise<void> {
        const mode = await this.execute<string>(
            "return document.documentElement.dataset.vimceratopsFieldMode || ''",
        )
        if (
            mode === "visual" || mode === "visualline" ||
            mode === "operator"
        ) {
            await this.press(Key.ESCAPE)
        } else if (mode !== "normal") {
            await this.press(Key.F8)
        }
        try {
            await this.waitForMode("input", 3000)
        } catch (error) {
            // The settings re-enable after a fixture reset can land just after
            // the first F8; a focused editor accepts a retry.
            if (mode === "normal") throw error
            await sleep(120)
            await this.press(Key.F8)
            await this.waitForMode("input")
        }
    }

    /** A select-all delete can leave several empty blocks behind on a page
     * that otherwise keeps empty blocks. Remove them through the page's own
     * Backspace handling so the fixture starts on one clean empty block. */
    private async collapseEmptyBlocks(): Promise<void> {
        for (let attempt = 0; attempt < 32; attempt++) {
            const count = await this.probe<number>("blockCount")
            if (count <= 1) return
            const focused = await this.probe<boolean>(
                "focusBlock", count - 1, 0,
            )
            if (!focused) return
            await sleep(40)
            await this.driver.actions().sendKeys(Key.BACK_SPACE).perform()
            await sleep(80)
            const after = await this.probe<number>("blockCount")
            if (after >= count) {
                this.record("reset.collapse.stalled", { count, after })
                return
            }
        }
        this.record("reset.collapse.limit")
    }

    /** Seed a model-owned playground editor through its own API. Model
     * editors often enable auto-close/input rules that would rewrite native
     * fixture typing, so the probe resets the document directly. */
    private async resetDocumentWithProbe(text: string): Promise<boolean> {
        this.record("reset.probe", { text })
        await this.browser.switchToSite()
        const reset = await this.probe<boolean>("resetDocument", text)
        if (!reset) {
            throw new Error(
                "live probe could not reset the editor document",
            )
        }
        await this.waitFor(
            `fixture ${JSON.stringify(text)}`,
            async () => (await this.docText()) === text,
        )
        if (this.settleMs) await sleep(this.settleMs)
        await sleep(80)
        await this.enterInputFromFocusedEditor()
        this.record("reset.ok")
        return true
    }

    /** Reset by driving the editor UI natively: with the extension disabled,
     * select all editor content, delete it, then type the fixture. Enter
     * creates the site's own blocks between lines. */
    async resetDocument(text: string): Promise<boolean> {
        if (this.profile.resetMode === "probe")
            return this.resetDocumentWithProbe(text)
        this.record("reset.begin", { text })
        await this.browser.switchToSite()
        await this.browser.setExtensionEnabled(false)
        let failure: unknown
        try {
            if (!(await this.ensureBodyBlock())) {
                throw new Error("live editor has no editable body block")
            }
            await sleep(Math.max(120, this.settleMs))
            await this.focusEditor()
            await sleep(60)
            const selected = await this.probe<boolean>("selectAll")
            if (!selected) {
                throw new Error("live probe could not select the editor content")
            }
            await this.driver.actions().sendKeys(Key.BACK_SPACE).perform()
            await this.waitFor(
                "editor content to clear",
                async () =>
                    (await this.docText()).replace(/\n+/g, "") === "",
            )
            this.record("reset.cleared")
            // Notion's model commits the deletion on a later task; wait
            // before collapsing/typing so old text cannot merge with the
            // fixture text.
            await sleep(Math.max(120, this.settleMs))
            await this.collapseEmptyBlocks()
            // Deleting all content can leave an empty Notion page with no
            // block at all. Recreate one via the title, then focus it so the
            // fixture typing does not land in the title or nowhere.
            if (!(await this.ensureBodyBlock())) {
                throw new Error("live editor has no body block after clearing")
            }
            const focused = await this.probe<boolean>("focusStart")
            if (!focused) {
                throw new Error("live probe found no body block to seed")
            }
            this.record("reset.seeded", {
                blockCount: await this.probe<number>("blockCount"),
            })
            await sleep(Math.max(80, this.settleMs))

            if (text.length) {
                const lines = text.split("\n")
                for (let index = 0; index < lines.length; index++) {
                    if (lines[index]) {
                        await this.driver.actions().sendKeys(lines[index])
                            .perform()
                        await sleep(Math.max(50, Math.floor(this.settleMs / 2)))
                    }
                    if (index < lines.length - 1) {
                        await sleep(40)
                        await this.driver.actions().sendKeys(Key.ENTER)
                            .perform()
                        await sleep(Math.max(70, Math.floor(this.settleMs / 2)))
                    }
                }
            }
            try {
                await this.waitFor(
                    `fixture ${JSON.stringify(text)}`,
                    async () => (await this.docText()) === text,
                )
            } catch (_) {
                const actual = await this.docText()
                throw new Error(
                    `live reset expected ${JSON.stringify(text)}, got ${
                        JSON.stringify(actual)
                    }`,
                )
            }
            // Let Notion finish committing the reset and start a new undo
            // group before the case's own edits run.
            await sleep(600)
            this.record("reset.ok")
            return true
        } catch (error) {
            failure = error
            this.record("reset.failed", {
                error: error instanceof Error ? error.message : String(error),
            })
            throw error
        } finally {
            await this.browser.setExtensionEnabled(true)
            await this.browser.switchToSite()
            if (this.settleMs) await sleep(this.settleMs)
            // Re-enabling with the editor focused activates the guest in
            // insert mode; restore the matrix's normal mode so cases that
            // reset mid-run continue with Vim keys.
            try {
                await this.enterInputFromFocusedEditor()
            } catch (restoreError) {
                // Preserve the reset failure when there already was one.
                if (!failure) throw restoreError
            }
        }
    }

    docText(): Promise<string> {
        return this.probe<string>("docText")
    }

    docJSON(): Promise<string> {
        return this.probe<string>("docJSON")
    }

    selectionJSON(): Promise<string> {
        return this.probe<string>("selectionJSON")
    }

    caret(): Promise<number> {
        return this.probe<number>("caret")
    }

    range(): Promise<MatrixRange> {
        return this.probe<MatrixRange>("range")
    }

    async placeAt(needle: string, offset = 0): Promise<boolean> {
        const placed = await this.probe<boolean>("placeAt", needle, offset)
        this.record("placeAt", { needle, offset, placed })
        return placed
    }

    async settlePlacement(): Promise<void> {
        await this.browser.switchToSite()
        // Do not wait on requestAnimationFrame here: Firefox throttles or
        // suspends frames when the window is occluded/unfocused, which made
        // otherwise fast placements hit Selenium's 30 s script timeout.
        // A timer plus the profile's settle window is enough for Notion's
        // selection/model handoff.
        await sleep(this.settleMs || 0)
    }

    async mouseSelect(needle: string): Promise<boolean> {
        const selected = await this.probe<boolean>("mouseSelect", needle)
        this.record("mouseSelect", { needle, selected })
        return selected
    }

    async typeIntoEditor(typed: string): Promise<void> {
        this.record("typeIntoEditor", { typed })
        await this.browser.switchToSite()
        const root = await this.driver.findElement(
            By.css(this.profile.focus),
        )
        await root.sendKeys(typed, Key.ESCAPE)
    }

    private async waitGuestReady(): Promise<void> {
        await this.driver.wait(
            () =>
                this.execute<boolean>(
                    'return document.documentElement.dataset.vimceratopsGuestReady === "1"',
                ),
            15000,
            "Timed out waiting for the guest to be ready",
            25,
        )
    }
}
