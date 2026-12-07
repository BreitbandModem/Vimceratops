/* Test page API for the copied Tridactyl e2e suite.
 *
 * This page is loaded as the test browser's newtab by the test build only.
 * It provides the small `tri.config` / `tri.excmds` surface the suite calls;
 * the actual maps live in browser.storage.local and are applied by every
 * content script.
 */
(() => {
  "use strict"

  const CONFIG_KEY = "__vimceratopsTestConfig"
  const CLIP_KEY = "__vimceratopsTestClip"
  const SETTINGS_KEY = "settings"

  const defaults = () => ({ inputmaps: {}, imaps: {}, blockUnmapped: true })

  async function readConfig() {
    const stored = await browser.storage.local.get(CONFIG_KEY)
    return { ...defaults(), ...(stored[CONFIG_KEY] || {}) }
  }

  async function writeConfig(config) {
    await browser.storage.local.set({ [CONFIG_KEY]: config })
  }

  async function set(name, key, value) {
    const config = await readConfig()
    if (name === "inputmaps") {
      config.inputmaps[key] = String(value ?? "")
    } else if (name === "imaps") {
      config.imaps[key] = String(value ?? "")
    } else if (name === "inputmodeblockunmapped") {
      config.blockUnmapped = String(value ?? key) === "true"
    } else {
      return
    }
    await writeConfig(config)
  }

  async function clear() {
    await browser.storage.local.remove([CONFIG_KEY, SETTINGS_KEY])
  }

  async function get(name, key) {
    const config = await readConfig()
    if (name === "inputmaps") return config.inputmaps[key ?? ""]
    if (name === "imaps") return config.imaps[key ?? ""]
    if (name === "inputmodeblockunmapped")
      return String(config.blockUnmapped)
    return undefined
  }

  window.tri = {
    config: { set, clear, get },
    // The guest settings module reads the "settings" storage key; tests write
    // it before navigating so the content script boots with the test policy.
    settings: {
      get: async () => (await browser.storage.local.get(SETTINGS_KEY))[SETTINGS_KEY] ?? null,
      set: async (patch) => {
        const current = (await browser.storage.local.get(SETTINGS_KEY))[SETTINGS_KEY] ?? {}
        const next = { ...current, ...patch }
        await browser.storage.local.set({ [SETTINGS_KEY]: next })
        return next
      },
      clear: async () => browser.storage.local.remove(SETTINGS_KEY),
    },
    excmds: {
      yank: async (text) => {
        await browser.storage.local.set({ [CLIP_KEY]: String(text) })
      },
      getclip: async () => {
        const stored = await browser.storage.local.get(CLIP_KEY)
        return stored[CLIP_KEY] ?? ""
      },
    },
  }
})()
