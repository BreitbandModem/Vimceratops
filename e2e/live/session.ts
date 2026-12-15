/** Headed browser session for the live website probe.
 *
 * Unlike the local e2e session this keeps two tabs: the test extension's
 * harness tab (for test config and the temporary extension switch) and the
 * site tab, where the user logs in and navigates manually before the matrix
 * starts. */
import { resolve } from "path"
import { createInterface } from "node:readline/promises"
import { Browser, Builder, By } from "selenium-webdriver"
import {
    Driver,
    Options,
    ServiceBuilder,
} from "selenium-webdriver/firefox"
import { getNewestFileIn, waitForGuestReady } from "../utils"
import { setEditorConfig } from "../editor_fixture"
import { TEST_ONLY_BINDINGS } from "../sandboxes/capabilities"
import type { LiveSiteProfile } from "./profile"
import {
    loadSavedSession,
    sessionFile,
    writeSavedSession,
} from "./session_state"

export interface LiveStartOptions {
    /** Skip the interactive login/navigation pause (local probe tests). */
    noPrompt?: boolean
    headless?: boolean
    /** Ignore a saved login session and ask for a fresh login. */
    fresh?: boolean
}

function originOf(url: string): string {
    try {
        return new URL(url).origin
    } catch (_) {
        return ""
    }
}

const sleep = (ms: number): Promise<void> =>
    new Promise(resolve => setTimeout(resolve, ms))

export class LiveBrowser {
    private constructor(
        readonly driver: Driver,
        private readonly extensionHandle: string,
        private readonly siteHandle: string,
        private readonly profileId: string,
    ) {}

    static async start(
        profile: LiveSiteProfile,
        options: LiveStartOptions = {},
    ): Promise<LiveBrowser> {
        const extensionPath = process.env.VIM_EXTENSION_TEST_ZIP
            ? resolve(process.env.VIM_EXTENSION_TEST_ZIP)
            : await getNewestFileIn(resolve("artifacts-test"))
        if (!extensionPath) {
            throw new Error(
                "No test extension zip. Run: npm run build:test && npm run zip:test",
            )
        }

        const firefox = new Options()
        // The live browser sits behind the terminal that pressed Enter, so
        // Firefox treats the tab as occluded/background and clamps short
        // timers to ~1s. That turns every `setTimeout(0)` page turn into a
        // multi-second stall and causes spurious mode timeouts. Keep the
        // short timers unthrottled for the test browser.
        firefox.setPreference("dom.min_background_timeout_value", 4)
        firefox.setPreference(
            "dom.min_background_timeout_value_without_budget_throttling",
            4,
        )
        firefox.setPreference("dom.timeout.enable_budget_timer_throttling", false)
        if (
            options.headless ||
            process.env.VIMCERATOPS_LIVE_HEADLESS === "1"
        ) {
            firefox.addArguments("--headless")
        }
        const driver = new Builder()
            .forBrowser(Browser.FIREFOX)
            .setFirefoxOptions(firefox)
            .setFirefoxService(
                new ServiceBuilder().addArguments("--allow-system-access"),
            )
            .build() as unknown as Driver

        try {
            await driver.installAddon(extensionPath, true)
            let handles: string[] = []
            await driver.wait(async () => {
                handles = await driver.getAllWindowHandles()
                return handles.length >= 2
            }, 15000, "Timed out waiting for the extension harness tab")

            let extensionHandle = handles[handles.length - 1]
            for (const handle of handles) {
                await driver.switchTo().window(handle)
                try {
                    const url = await driver.getCurrentUrl()
                    if (url.startsWith("moz-extension://")) {
                        extensionHandle = handle
                        break
                    }
                } catch (_) {
                    // A tab can disappear while inspecting it.
                }
            }
            await driver.switchTo().window(extensionHandle)
            await driver.wait(
                () =>
                    driver.executeScript<boolean>(
                        "return Boolean(window.tri)",
                    ),
                60000,
                "Timed out waiting for window.tri in the extension tab",
            )
            await setEditorConfig(
                driver,
                TEST_ONLY_BINDINGS,
                { inputmodeblockunmapped: "true" },
            )

            // Open the site in its own tab. The extension tab stays open so
            // the live runner can toggle the extension around UI typing.
            await driver.switchTo().newWindow("tab")
            const openedHandle = await driver.getWindowHandle()
            const fresh = options.fresh ||
                process.env.VIMCERATOPS_LIVE_FRESH === "1"
            const saved = fresh || profile.public
                ? null
                : loadSavedSession(profile.id)
            const overrideUrl = process.env.VIMCERATOPS_LIVE_URL
            const noPrompt = profile.public || options.noPrompt ||
                process.env.VIMCERATOPS_LIVE_NO_PROMPT === "1"

            let restored = false
            if (saved) {
                const savedOrigin = originOf(saved.url)
                const targetUrl = overrideUrl || saved.url
                const targetOrigin = originOf(targetUrl) || savedOrigin
                try {
                    // A site root can redirect to its identity host before
                    // the session cookies exist, and cookie writes then fail
                    // for the wrong domain. Land on a same-origin static
                    // path first, install the session, then open the app.
                    await driver.get(targetOrigin
                        ? `${targetOrigin}/favicon.ico`
                        : targetUrl)
                    for (const cookie of saved.cookies) {
                        const spec: Record<string, any> = { ...cookie }
                        if (
                            spec.sameSite &&
                            !["Strict", "Lax", "None"].includes(spec.sameSite)
                        ) {
                            delete spec.sameSite
                        }
                        if (spec.sameSite === "None" && !spec.secure) {
                            delete spec.sameSite
                        }
                        try {
                            await driver.manage().addCookie(spec)
                        } catch (_) {
                            // Expired or malformed cookies are skipped.
                        }
                    }
                    const currentOrigin = originOf(
                        await driver.getCurrentUrl().catch(() => ""),
                    )
                    if (
                        currentOrigin === targetOrigin &&
                        Object.keys(saved.localStorage).length
                    ) {
                        for (const [key, value] of Object.entries(
                            saved.localStorage,
                        )) {
                            await driver.executeScript(
                                `localStorage.setItem(${
                                    JSON.stringify(key)
                                }, ${JSON.stringify(value)})`,
                            ).catch(() => undefined)
                        }
                    }
                    await driver.get(targetUrl)
                    await driver.wait(async () => {
                        // An expired session redirects to the identity host;
                        // do not accept that as a restored site session.
                        const current = await driver.getCurrentUrl()
                            .catch(() => "")
                        if (targetOrigin && originOf(current) !== targetOrigin)
                            return false
                        const found = await driver.findElements(
                            By.css(profile.ready ?? profile.focus),
                        )
                        if (!found.length) return false
                        return found[0].isDisplayed().catch(() => true)
                    }, 12000, "saved session did not restore the site")
                    restored = true
                } catch (_) {
                    // Fall through to a manual login prompt.
                }
                if (restored) {
                    process.stdout.write(
                        `Restored saved ${profile.name} login session from ${sessionFile(profile.id)}\n`,
                    )
                }
            }
            if (!restored) {
                await driver.get(overrideUrl || profile.url)
            }
            if (profile.public) {
                // Public playgrounds have no login flow; wait for the editor
                // host before injecting the probe.
                const readySelector = profile.ready ?? profile.focus
                await driver.wait(async () => {
                    const found = await driver.findElements(
                        By.css(readySelector),
                    )
                    return found.length > 0 &&
                        await found[0].isDisplayed().catch(() => true)
                }, 15000, `Timed out waiting for ${profile.name}`)
            }

            if (!noPrompt) {
                process.stdout.write([
                    "",
                    `Vimceratops live probe: ${profile.name}`,
                    ...(restored
                        ? [
                            "Saved login restored. Navigate to the test page if needed.",
                        ]
                        : [
                            "1. Log in and navigate to a disposable test page.",
                            "2. Leave the editor visible in this browser tab.",
                            "3. Return to this terminal and press Enter to start the matrix.",
                        ]),
                    "Press Enter here to start.",
                    "",
                ].join("\n"))
                const rl = createInterface({
                    input: process.stdin,
                    output: process.stdout,
                })
                try {
                    await rl.question("Ready? ")
                } finally {
                    rl.close()
                }
            }

            // The user may have opened the test page in a new tab; pick the
            // last non-extension HTTP(S) tab.
            const candidates: Array<{ handle: string; url: string }> = []
            for (const handle of await driver.getAllWindowHandles()) {
                if (handle === extensionHandle) continue
                try {
                    await driver.switchTo().window(handle)
                    candidates.push({
                        handle,
                        url: await driver.getCurrentUrl(),
                    })
                } catch (_) {
                    // Closed tab.
                }
            }
            const chosen = [...candidates].reverse()
                .find(candidate => /^https?:/i.test(candidate.url)) ??
                candidates.find(candidate => candidate.handle === openedHandle)
            if (!chosen) {
                throw new Error(
                    "No site tab is open. Keep the logged-in page open when pressing Enter.",
                )
            }
            await driver.switchTo().window(chosen.handle)
            await waitForGuestReady(driver, 15000)
            return new LiveBrowser(
                driver,
                extensionHandle,
                chosen.handle,
                profile.id,
            )
        } catch (error) {
            try {
                await driver.quit()
            } catch (_) {
                // Startup already failed.
            }
            throw error
        }
    }

    async switchToSite(): Promise<void> {
        await this.driver.switchTo().window(this.siteHandle)
    }

    async switchToExtension(): Promise<void> {
        await this.driver.switchTo().window(this.extensionHandle)
    }

    /** Temporarily disable or re-enable the extension through its own test
     * harness. The live runner uses this around native-key fixture typing so
     * the guest does not interpret the fixture as Vim commands. */
    async setExtensionEnabled(enabled: boolean): Promise<void> {
        await this.switchToExtension()
        await this.driver.executeScript(
            `return tri.settings.set({ enabled: ${enabled} })`,
        )
        await this.switchToSite()
        if (!enabled) {
            try {
                await this.driver.wait(
                    () =>
                        this.driver.executeScript<boolean>(
                            "return !document.documentElement.dataset.vimceratopsFieldMode",
                        ),
                    1500,
                    "Timed out waiting for the extension to release the editor",
                )
            } catch (_) {
                // It was already inactive.
            }
        } else {
            await sleep(80)
        }
    }

    async currentSiteUrl(): Promise<string> {
        try {
            await this.switchToSite()
            return await this.driver.getCurrentUrl()
        } catch (_) {
            return ""
        }
    }

    /** Read the extension's test settings for failure diagnostics. Best
     * effort: switches tabs and always returns to the site tab. */
    async extensionSettings(): Promise<unknown> {
        try {
            await this.switchToExtension()
            return await this.driver.executeScript(
                "return tri.settings.get()",
            )
        } catch (error) {
            return {
                error: error instanceof Error ? error.message : String(error),
            }
        } finally {
            try {
                await this.switchToSite()
            } catch (_) {
                // The site tab may have closed; the caller reports original.
            }
        }
    }

    /** Persist the site's cookies and localStorage so the next live run skips
     * the manual login. Best effort: a failed save never fails the matrix. */
    async saveSession(): Promise<void> {
        try {
            await this.switchToSite()
            const url = await this.driver.getCurrentUrl()
            if (!/^https?:/i.test(url)) return
            const cookies = await this.driver.manage().getCookies()
            const localStorage = await this.driver.executeScript<
                Record<string, string>
            >(`
                try {
                    return Object.fromEntries(Object.entries(localStorage))
                } catch (_) {
                    return {}
                }
            `)
            writeSavedSession(this.profileId, {
                url,
                savedAt: new Date().toISOString(),
                cookies: cookies.map(cookie => ({
                    name: cookie.name,
                    value: cookie.value,
                    path: cookie.path,
                    domain: cookie.domain,
                    secure: cookie.secure,
                    httpOnly: cookie.httpOnly,
                    expiry: typeof cookie.expiry === "number"
                        ? cookie.expiry
                        : undefined,
                    sameSite: cookie.sameSite,
                })),
                localStorage: localStorage ?? {},
            })
        } catch (_) {
            // Session saving is a convenience, not part of the test result.
        }
    }

    async stop(): Promise<void> {
        try {
            await this.driver.quit()
        } catch (_) {
            // The driver already exited.
        }
    }
}
