import { promises as fs } from "fs"
import * as path from "path"
import * as process from "process"
import { Browser, Builder, Key } from "selenium-webdriver"
import { Driver, Options, ServiceBuilder } from "selenium-webdriver/firefox"
const env = process.env
const drivers = new Set<Driver>()
let sessionDriver: Driver | undefined
let sessionExtensionUrl: string | undefined
let sessionHandle: string | undefined

/** Returns the path of the newest extension artifact in directory. */
export async function getNewestFileIn(directory: string): Promise<string> {
    try {
        // Get list of files and their stat structs. Directories are ignored:
        // web-ext-artifacts only contains installable zips and xpis.
        const names = await fs.readdir(directory)
        const stats = await Promise.all(
            names.map(async name => {
                const filePath = path.join(directory, name)
                const stat = await fs.stat(filePath)
                if (!stat.isFile() || !/\.(zip|xpi)$/i.test(filePath))
                    return null
                return { path: filePath, mtime: stat.mtime }
            }),
        )

        // Sort by most recent and return the path of the newest file
        return stats
            .filter((entry): entry is { path: string; mtime: Date } => !!entry)
            .sort((a, b) => b.mtime.getTime() - a.mtime.getTime())[0]?.path
    } catch (error) {
        console.error(`Error reading directory ${directory}:`, error)
        throw new Error("Couldn't find extension path")
    }
}

/** Put a reused browser back on the extension page with default config.
 * Tests call getDriver() at the start of each test, so resetting here gives
 * every test an isolated starting point without paying for a new Firefox. */
async function resetDriverSession(driver: Driver): Promise<void> {
    const extensionUrl = sessionExtensionUrl
    if (!extensionUrl) throw new Error("Session has no extension URL")

    // A failed test may have left us inside the command-line iframe.
    try {
        await driver.switchTo().defaultContent()
    } catch (_) {
        // No frame context to leave.
    }

    // Tests that open tabs must not leak them into the next test.
    const handles = await driver.getAllWindowHandles()
    for (const handle of handles) {
        if (handle === sessionHandle) continue
        try {
            await driver.switchTo().window(handle)
            await driver.close()
        } catch (_) {
            // The tab disappeared between listing and closing it.
        }
    }
    try {
        await driver.switchTo().window(sessionHandle)
    } catch (_) {
        // A test closed the session tab; open a replacement.
        await driver.switchTo().newWindow("tab")
        sessionHandle = await driver.getWindowHandle()
    }

    await driver.get(extensionUrl)
    // The content script re-runs after navigation; wait for its API.
    await driver.wait(
        () => driver.executeScript<boolean>("return Boolean(window.tri)"),
        10000,
        "Timed out waiting for window.tri on the extension page",
    )
    // clear("config") resets user bindings and leaves defaults in place;
    // clear("local") would also remove extension state we still need.
    await driver.executeScript('return tri.config.clear("config")')
}

/** Wait until the guest content script has loaded its settings and the test
 * config. Both land asynchronously after document_start; a key sent before
 * then (F8 in particular) is silently dropped by `activate()`. */
export async function waitForGuestReady(
    driver: Driver,
    timeout = 10000,
): Promise<void> {
    await driver.wait(
        () =>
            driver.executeScript<boolean>(
                'return document.documentElement.dataset.vimceratopsGuestReady === "1"',
            ),
        timeout,
        "Timed out waiting for the guest to be ready",
        25,
    )
}

/** Send the test build's F8 (enter the guest's normal mode), after the guest
 * is ready to receive it. Falls through immediately on an already-ready
 * document, so repeated F8s inside one page cost nothing. */
export async function sendF8(driver: Driver): Promise<void> {
    await waitForGuestReady(driver)
    await driver.actions().sendKeys(Key.F8).perform()
}

/** Wait until the guest content script inside a same-origin frame is ready.
 * Key events go to the focused document, so a frame editor needs the frame's
 * own signal, not the top document's. */
export async function waitForFrameGuest(
    driver: Driver,
    frameId: string,
    timeout = 10000,
): Promise<void> {
    await driver.wait(
        () =>
            driver.executeScript<boolean>(`
                const doc = document.getElementById(${JSON.stringify(frameId)})
                    ?.contentDocument
                return doc?.documentElement?.dataset.vimceratopsGuestReady === "1"
            `),
        timeout,
        `Timed out waiting for the guest in #${frameId}`,
        25,
    )
}

export async function getDriver() {
    if (sessionDriver) {
        await resetDriverSession(sessionDriver)
        return sessionDriver
    }

    const extensionPath = process.env.VIM_EXTENSION_TEST_ZIP
        ? path.resolve(process.env.VIM_EXTENSION_TEST_ZIP)
        : await getNewestFileIn(path.resolve("artifacts-test"))
    if (!extensionPath)
        throw new Error(
            "No test extension zip. Run: npm run build:test && npm run zip:test",
        )

    const options = new Options()
    if (!env["HEADED"]) {
        options.addArguments("--headless")
    }
    // Serve the Jira sandbox from its real hostname so the Jira site policy
    // matches, without depending on external DNS or HTTPS.
    options.setPreference("network.dns.localDomains", "jira.atlassian.net")
    options.setPreference("network.stricttransportsecurity.preloadlist", false)
    const driver = new Builder()
        .forBrowser(Browser.FIREFOX)
        .setFirefoxOptions(options)
        // Required to evaluate scripts in extension pages; only for test browsers.
        .setFirefoxService(new ServiceBuilder().addArguments("--allow-system-access"))
        .build() as unknown as Driver
    drivers.add(driver)

    // This will be the default tab.
    await driver.installAddon(extensionPath, true)
    // Wait for multiple window handles to be available (extension may open in new tab)
    let handles: string[] = []
    await driver.wait(async () => {
        handles = await driver.getAllWindowHandles()
        return handles.length >= 2
    }, 10000, "Timed out waiting for two tabs after extension installation")

    // The extension opens its own tab, but handle order is not guaranteed.
    // Prefer the moz-extension tab over "the last one".
    let extensionHandle: string = handles[handles.length - 1]
    for (const handle of handles) {
        await driver.switchTo().window(handle)
        try {
            const url = await driver.getCurrentUrl()
            if (url.startsWith("moz-extension://")) {
                extensionHandle = handle
                break
            }
        } catch (_) {
            // A tab can disappear while we inspect it; try the next one.
        }
    }
    // Kill every other tab, including the original one.
    for (const handle of handles) {
        if (handle === extensionHandle) continue
        await driver.switchTo().window(handle)
        await driver.close()
    }
    await driver.switchTo().window(extensionHandle)
    await driver.wait(
        () => driver.executeScript<boolean>("return Boolean(window.tri)"),
        60000,
        "Timed out waiting for window.tri in the extension tab",
    )
    // Keep this browser for the rest of the test file. getDriver() resets it
    // between tests; the suite-wide afterAll quits it.
    sessionDriver = driver
    sessionExtensionUrl = await driver.getCurrentUrl()
    sessionHandle = await driver.getWindowHandle()
    // Now return the window that we want to use.
    return driver
}

/** Kept for existing suites. The browser is now shared across the tests in
 * a file, so per-test cleanup would defeat the purpose; the suite-wide
 * afterAll calls quitAllDrivers instead. */
export async function quitDrivers() {
    // Intentionally empty.
}

/** Quit every browser started in this test file. Best effort: a failed quit
 * must not turn a passing suite into a failure, but it is logged. */
export async function quitAllDrivers() {
    const current = [...drivers]
    sessionDriver = undefined
    sessionExtensionUrl = undefined
    sessionHandle = undefined
    const results = await Promise.allSettled(
        current.map(driver =>
            driver.quit().finally(() => drivers.delete(driver)),
        ),
    )
    for (const result of results) {
        if (result.status === "rejected")
            console.warn("Failed to quit a test browser:", result.reason)
    }
}
