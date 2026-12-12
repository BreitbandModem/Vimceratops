/** Test-only configuration plumbing for the copied Tridactyl e2e suite.
 *
 * The suite drives `tri.config` from the extension's test page. The test page
 * writes a config object to browser.storage.local; every content script in
 * every frame applies it. This is what lets an editor inside an iframe see
 * the same maps as the top frame.
 *
 * None of this runs in a production build: the installer is behind
 * __VIM_EXTENSION_TEST__, which esbuild replaces with false.
 */

import {
    resetKeymaps,
    setInsertMap,
    setNormalMap,
} from "./keymaps"
import { settings } from "./settings"
import * as ui from "./ui"

declare const browser: any
declare const __VIM_EXTENSION_TEST__: boolean

const TEST_CONFIG_KEY = "__vimceratopsTestConfig"
const TEST_CLIP_KEY = "__vimceratopsTestClip"

export interface TestConfig {
    inputmaps: Record<string, string>
    imaps: Record<string, string>
    blockUnmapped: boolean
}

/** Whether the real content-script boot has finished its first settings
 * read. Readiness needs both halves: until settings load, `activate()`
 * refuses keys, and until the test config applies, F8 is not bound. */
let settingsLoaded = false
let configApplied = false

function markReadyWhenComplete(): void {
    if (!settingsLoaded || !configApplied) return
    document.documentElement.dataset.vimceratopsGuestReady = "1"
}

/** Called from the guest boot once `settingsReady` resolves. The e2e suite
 * waits for `vimceratopsGuestReady` before sending F8; both the settings
 * read and this config apply run asynchronously after document_start. */
export function markReady(): void {
    settingsLoaded = true
    markReadyWhenComplete()
}

function defaults(): TestConfig {
    return { inputmaps: {}, imaps: {}, blockUnmapped: true }
}

function translate(command: string): string {
    return command
        .replace(/\bmode editorvisualline\b/g, "mode visualline")
        .replace(/\bmode editorvisual\b/g, "mode visual")
        .replace(/\bmode editoroperator\b/g, "mode operator")
        .replace(/\bmode editorchar\b/g, "mode char")
        .replace(/\bmode input\b/g, "mode normal")
}

function apply(config: TestConfig): void {
    resetKeymaps()
    for (const [key, command] of Object.entries(config.inputmaps || {}))
        setNormalMap(key, translate(command))
    for (const [key, command] of Object.entries(config.imaps || {}))
        setInsertMap(key, translate(command))
    settings.blockUnmapped = config.blockUnmapped !== false
    document.documentElement.dataset.vimceratopsTestReady = "1"
    configApplied = true
    markReadyWhenComplete()
    ui.render()
}

async function readConfig(): Promise<TestConfig> {
    try {
        const stored = await browser.storage.local.get(TEST_CONFIG_KEY)
        return { ...defaults(), ...(stored[TEST_CONFIG_KEY] || {}) }
    } catch (_) {
        return defaults()
    }
}

function install(): void {
    try {
        browser.storage.onChanged.addListener(
            (changes: Record<string, any>, area: string) => {
                if (area !== "local" || !changes[TEST_CONFIG_KEY]) return
                apply({
                    ...defaults(),
                    ...(changes[TEST_CONFIG_KEY].newValue || {}),
                })
            },
        )
    } catch (_) {
        // Not a webextension context.
    }

    void readConfig().then(apply)
}

/** The test page stands in for Tridactyl's clipboard. Wrap the whole body
 * in the compile-time flag so esbuild removes the storage reference from a
 * production bundle (the production manifest has no "storage" permission). */
export function recordTestClip(text: string): void {
    if (__VIM_EXTENSION_TEST__) {
        try {
            void browser.storage.local.set({ [TEST_CLIP_KEY]: text })
        } catch (_) {
            // Not a webextension context.
        }
    }
}

if (__VIM_EXTENSION_TEST__) install()
