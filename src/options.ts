/** Options page: reads and writes the guest settings.
 *
 * The form is deliberately plain DOM: the extension has no UI framework and
 * the page only needs to stay in sync with `src/settings.ts`.
 */

import { Mode } from "./state"
import { BADGE_COLOURS } from "./theme"
import {
    DEFAULT_SETTINGS,
    HintRule,
    KEYMAP_MODES,
    KeymapOverrides,
    MAX_CUSTOM_CSS,
    MAX_HINT_RULES,
    MAX_HINT_VALUE,
    Settings,
    SiteRule,
    isValidMapKey,
    normaliseEscapeKey,
    saveSettings,
    settings,
    settingsReady,
    validateKeymapCommand,
} from "./settings"

const COLOUR_MODES: Mode[] = [
    "insert",
    "normal",
    "visual",
    "visualline",
    "operator",
    "char",
]

const MODE_LABELS: Record<Mode, string> = {
    insert: "Insert",
    normal: "Normal",
    visual: "Visual",
    visualline: "Visual line",
    operator: "Operator",
    char: "Char",
}

type StatusKind = "info" | "error" | "unsaved"

let dirty = false

function byId<T extends HTMLElement>(id: string): T {
    const element = document.getElementById(id)
    if (!element) throw new Error(`missing #${id}`)
    return element as T
}

const form = byId<HTMLFormElement>("settings")
const status = byId<HTMLSpanElement>("status")
const actions = byId<HTMLDivElement>("actions")
const discard = byId<HTMLButtonElement>("discard")
const save = byId<HTMLButtonElement>("save")
const sitePattern = byId<HTMLInputElement>("site-pattern")
const siteEnabled = byId<HTMLSelectElement>("site-enabled")
const siteError = byId<HTMLParagraphElement>("site-error")
const siteList = byId<HTMLUListElement>("site-list")
const keymapsInput = byId<HTMLTextAreaElement>("keymaps")
const keymapsError = byId<HTMLParagraphElement>("keymaps-error")
const hintRulesInput = byId<HTMLTextAreaElement>("hintRules")
const hintRulesError = byId<HTMLParagraphElement>("hintRules-error")
const escapeKeyInput = byId<HTMLInputElement>("insertEscapeKey")
const escapeKeyError = byId<HTMLParagraphElement>("escape-key-error")
const escapeKeyWarning = byId<HTMLParagraphElement>("escape-key-warning")
const customCssInput = byId<HTMLTextAreaElement>("customCss")
const customCssFile = byId<HTMLInputElement>("customCssFile")
const customCssError = byId<HTMLParagraphElement>("customCssError")
const playground = byId<HTMLIFrameElement>("playground")
const colourInputs = new Map<Mode, HTMLInputElement>()

let rules: SiteRule[] = []
const BASE_TITLE = document.title

function updateDirtyUi(): void {
    actions.classList.toggle("dirty", dirty)
    discard.disabled = !dirty
    save.disabled = !dirty
    document.title = dirty
        ? `● ${BASE_TITLE} — unsaved changes`
        : BASE_TITLE
}

function setStatus(message: string, kind: StatusKind = "info"): void {
    status.textContent = message
    status.classList.toggle("error", kind === "error")
    status.classList.toggle("unsaved", kind === "unsaved")
}

/** Mark the form as edited and make the sticky save bar say so. A validation
 * error stays visible until the next save attempt. */
function markDirty(): void {
    dirty = true
    updateDirtyUi()
    if (!status.classList.contains("error"))
        setStatus("Unsaved changes", "unsaved")
}

function clearDirty(message = ""): void {
    dirty = false
    updateDirtyUi()
    setStatus(message)
}

function setError(element: HTMLElement, message: string | null): void {
    element.textContent = message ?? ""
    element.hidden = !message
}

function cssLimitLabel(): string {
    return `${Math.floor(MAX_CUSTOM_CSS / 1024)} KB`
}

/** The playground is the real content script. Send it the current form values
 * as an in-memory patch; nothing here is written to storage. */
function playgroundPatch(): Partial<Settings> {
    const colours: Partial<Record<Mode, string>> = {}
    for (const mode of COLOUR_MODES) {
        const input = colourInputs.get(mode)
        if (input) colours[mode] = input.value
    }
    const patch: Partial<Settings> = {
        includeSensitiveFields: byId<HTMLInputElement>("includeSensitiveFields")
            .checked,
        blockUnmapped: byId<HTMLInputElement>("blockUnmapped").checked,
        escapeReleases: byId<HTMLInputElement>("escapeReleases").checked,
        debug: byId<HTMLInputElement>("debug").checked,
        badgeEnabled: byId<HTMLInputElement>("badgeEnabled").checked,
        badgePosition: byId<HTMLSelectElement>("badgePosition")
            .value as Settings["badgePosition"],
        badgeShowSuffix: byId<HTMLInputElement>("badgeShowSuffix").checked,
        ringEnabled: byId<HTMLInputElement>("ringEnabled").checked,
        customCss: customCssInput.value,
        badgeColours: colours,
    }
    const escapeKey = normaliseEscapeKey(escapeKeyInput.value)
    if (escapeKey) patch.insertEscapeKey = escapeKey
    try {
        patch.keymaps = parseKeymaps(keymapsInput.value)
    } catch (_) {
        // Keep the playground's current keymaps while the JSON is invalid.
    }
    try {
        patch.hintRules = parseHintRules(hintRulesInput.value)
    } catch (_) {
        // Keep the playground's current rules while the JSON is invalid.
    }
    return patch
}

function sendPlaygroundSettings(): void {
    const target = playground.contentWindow
    if (!target) return
    target.postMessage(
        { __vimceratopsPlayground: "settings", settings: playgroundPatch() },
        "*",
    )
}

let playgroundFrame = 0
function schedulePlayground(): void {
    if (playgroundFrame) return
    playgroundFrame = requestAnimationFrame(() => {
        playgroundFrame = 0
        sendPlaygroundSettings()
    })
}

window.addEventListener("message", event => {
    if (event.source !== playground.contentWindow) return
    const data = event.data
    if (!data || data.__vimceratopsPlayground !== "ready") return
    sendPlaygroundSettings()
})

// The initial "ready" message can be sent before this listener is installed.
// Ping the iframe on every load; its content script replies with "ready".
playground.addEventListener("load", () => {
    playground.contentWindow?.postMessage(
        { __vimceratopsPlayground: "ping" },
        "*",
    )
})

// The iframe can finish loading before options.js installs the listener
// above. The parent load event waits for subframes, so ping again there.
window.addEventListener("load", () => {
    playground.contentWindow?.postMessage(
        { __vimceratopsPlayground: "ping" },
        "*",
    )
})

/** Clear the save error and warn when the escape key is printable: that key
 * can no longer be typed in insert mode. */
function updateEscapeKeyHint(): void {
    setError(escapeKeyError, null)
    const token = normaliseEscapeKey(escapeKeyInput.value)
    const printable = !!token && token.length === 1
    escapeKeyWarning.hidden = !printable
    escapeKeyWarning.textContent = printable
        ? `"${token === " " ? "<Space>" : token}" is printable; it will no longer type in insert mode.`
        : ""
}

function renderSites(): void {
    siteList.replaceChildren()
    if (!rules.length) {
        const empty = document.createElement("li")
        empty.className = "empty"
        empty.textContent = "No site rules; the default policy applies everywhere."
        siteList.append(empty)
        return
    }
    for (const rule of rules) {
        const item = document.createElement("li")
        const pattern = document.createElement("code")
        pattern.textContent = rule.pattern

        const toggle = document.createElement("button")
        toggle.type = "button"
        toggle.className = rule.enabled ? "state-on" : "state-off"
        toggle.textContent = rule.enabled ? "Enabled" : "Disabled"
        toggle.title = "Toggle this rule"
        toggle.addEventListener("click", () => {
            rule.enabled = !rule.enabled
            renderSites()
            markDirty()
        })

        const remove = document.createElement("button")
        remove.type = "button"
        remove.textContent = "Remove"
        remove.addEventListener("click", () => {
            rules = rules.filter(candidate => candidate !== rule)
            renderSites()
            markDirty()
        })

        item.append(pattern, toggle, remove)
        siteList.append(item)
    }
}

function renderColours(): void {
    const container = byId<HTMLDivElement>("badge-colours")
    container.replaceChildren()
    colourInputs.clear()
    for (const mode of COLOUR_MODES) {
        const row = document.createElement("div")
        row.className = "colour-row"

        const label = document.createElement("label")
        label.htmlFor = `colour-${mode}`
        label.textContent = MODE_LABELS[mode]

        const input = document.createElement("input")
        input.type = "color"
        input.id = `colour-${mode}`
        input.value = settings.badgeColours[mode] ?? BADGE_COLOURS[mode]

        const code = document.createElement("code")
        code.textContent = input.value
        input.addEventListener("input", () => {
            code.textContent = input.value
        })

        colourInputs.set(mode, input)
        row.append(label, input, code)
        container.append(row)
    }
}

function render(): void {
    byId<HTMLInputElement>("enabled").checked = settings.enabled
    byId<HTMLInputElement>("defaultEnabled").checked = settings.defaultEnabled
    byId<HTMLInputElement>("includeSensitiveFields").checked =
        settings.includeSensitiveFields
    byId<HTMLInputElement>("blockUnmapped").checked = settings.blockUnmapped
    byId<HTMLInputElement>("escapeReleases").checked = settings.escapeReleases
    byId<HTMLInputElement>("debug").checked = settings.debug
    byId<HTMLInputElement>("badgeEnabled").checked = settings.badgeEnabled
    byId<HTMLSelectElement>("badgePosition").value = settings.badgePosition
    byId<HTMLInputElement>("badgeShowSuffix").checked = settings.badgeShowSuffix
    byId<HTMLInputElement>("ringEnabled").checked = settings.ringEnabled
    customCssInput.value = settings.customCss ?? ""
    keymapsInput.value = JSON.stringify(settings.keymaps ?? {}, null, 2)
    hintRulesInput.value = JSON.stringify(settings.hintRules ?? [], null, 2)
    escapeKeyInput.value =
        settings.insertEscapeKey === " " ? "<Space>" : settings.insertEscapeKey
    updateEscapeKeyHint()
    rules = settings.sites.map(rule => ({ ...rule }))
    renderSites()
    renderColours()
    clearDirty()
    schedulePlayground()
}

function patternError(pattern: string): string | null {
    if (!pattern.startsWith("/")) return null
    const end = pattern.lastIndexOf("/")
    if (end <= 0) return "A regular expression needs a closing /."
    try {
        new RegExp(pattern.slice(1, end), pattern.slice(end + 1))
        return null
    } catch (error) {
        return `Invalid regular expression: ${(error as Error).message}`
    }
}

function addRule(): void {
    setError(siteError, null)
    const pattern = sitePattern.value.trim()
    if (!pattern) {
        setError(siteError, "Enter a host, *.host or /regex/.")
        return
    }
    const problem = patternError(pattern)
    if (problem) {
        setError(siteError, problem)
        return
    }
    if (rules.some(rule => rule.pattern === pattern)) {
        setError(siteError, "That rule already exists.")
        return
    }
    rules.push({ pattern, enabled: siteEnabled.value === "true" })
    sitePattern.value = ""
    renderSites()
    markDirty()
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return !!value && typeof value === "object" && !Array.isArray(value)
}

function parseKeymaps(text: string): KeymapOverrides {
    const parsed = text.trim() ? JSON.parse(text) : {}
    if (!isRecord(parsed)) throw new Error("Keymaps must be a JSON object.")
    const keymaps: KeymapOverrides = {}
    const problems: string[] = []
    for (const [mode, map] of Object.entries(parsed)) {
        if (!(KEYMAP_MODES as string[]).includes(mode)) {
            problems.push(`Unknown mode "${mode}".`)
            continue
        }
        if (!isRecord(map)) {
            problems.push(`"${mode}" must map keys to command strings.`)
            continue
        }
        const clean: Record<string, string> = {}
        for (const [key, command] of Object.entries(map)) {
            if (!isValidMapKey(key)) {
                problems.push(`${mode}: invalid key "${key}".`)
                continue
            }
            if (typeof command !== "string") {
                problems.push(`${mode} ${key}: the command must be a string.`)
                continue
            }
            const commandError = validateKeymapCommand(command)
            if (commandError) {
                problems.push(`${mode} ${key}: ${commandError}`)
                continue
            }
            clean[key] = command.trim()
        }
        keymaps[mode as Mode] = clean
    }
    if (problems.length) throw new Error(problems.join("\n"))
    return keymaps
}

function parseHintRules(text: string): HintRule[] {
    const parsed = text.trim() ? JSON.parse(text) : []
    if (!Array.isArray(parsed)) throw new Error("Hint rules must be a JSON array.")
    if (parsed.length > MAX_HINT_RULES)
        throw new Error(`Use at most ${MAX_HINT_RULES} hint rules.`)
    const rules: HintRule[] = []
    const problems: string[] = []
    const fields = [
        "pattern",
        "selector",
        "excludeSelector",
        "textFilter",
        "includeDefaultHintables",
    ]
    parsed.forEach((entry, index) => {
        const label = `Rule ${index + 1}`
        if (!isRecord(entry)) {
            problems.push(`${label} must be an object.`)
            return
        }
        for (const key of Object.keys(entry)) {
            if (!fields.includes(key))
                problems.push(`${label}: unknown field "${key}".`)
        }
        const pattern =
            typeof entry.pattern === "string" ? entry.pattern.trim() : ""
        if (!pattern) {
            problems.push(`${label}: pattern is required.`)
            return
        }
        if (pattern.length > 500) {
            problems.push(`${label}: pattern is too long.`)
            return
        }
        const patternProblem = patternError(pattern)
        if (patternProblem) problems.push(`${label}: ${patternProblem}`)
        const rule: HintRule = { pattern }
        for (const field of ["selector", "excludeSelector", "textFilter"]) {
            const value = entry[field]
            if (value === undefined) continue
            if (typeof value !== "string" || !value.trim()) {
                problems.push(`${label}: ${field} must be a non-empty string.`)
                continue
            }
            const trimmed = value.trim()
            if (trimmed.length > MAX_HINT_VALUE) {
                problems.push(`${label}: ${field} is too long.`)
                continue
            }
            if (field === "textFilter") {
                rule.textFilter = trimmed
                continue
            }
            try {
                document.createDocumentFragment().querySelector(trimmed)
            } catch (_) {
                problems.push(`${label}: ${field} is not a valid CSS selector.`)
                continue
            }
            if (field === "selector") rule.selector = trimmed
            else rule.excludeSelector = trimmed
        }
        if (entry.includeDefaultHintables !== undefined) {
            if (typeof entry.includeDefaultHintables !== "boolean")
                problems.push(
                    `${label}: includeDefaultHintables must be true or false.`,
                )
            else
                rule.includeDefaultHintables =
                    entry.includeDefaultHintables
        }
        if (!rule.selector && !rule.excludeSelector && !rule.textFilter) {
            problems.push(
                `${label}: set selector, excludeSelector or textFilter.`,
            )
            return
        }
        rules.push(rule)
    })
    if (problems.length) throw new Error(problems.join("\n"))
    return rules
}

function collect(insertEscapeKey: string, hintRules: HintRule[]): Partial<Settings> {
    const keymaps = parseKeymaps(keymapsInput.value)
    const colours: Partial<Record<Mode, string>> = {}
    for (const mode of COLOUR_MODES) {
        const input = colourInputs.get(mode)
        if (input) colours[mode] = input.value
    }
    return {
        enabled: byId<HTMLInputElement>("enabled").checked,
        defaultEnabled: byId<HTMLInputElement>("defaultEnabled").checked,
        includeSensitiveFields: byId<HTMLInputElement>("includeSensitiveFields")
            .checked,
        blockUnmapped: byId<HTMLInputElement>("blockUnmapped").checked,
        escapeReleases: byId<HTMLInputElement>("escapeReleases").checked,
        insertEscapeKey,
        debug: byId<HTMLInputElement>("debug").checked,
        badgeEnabled: byId<HTMLInputElement>("badgeEnabled").checked,
        badgePosition: byId<HTMLSelectElement>("badgePosition")
            .value as Settings["badgePosition"],
        badgeShowSuffix: byId<HTMLInputElement>("badgeShowSuffix").checked,
        ringEnabled: byId<HTMLInputElement>("ringEnabled").checked,
        customCss: customCssInput.value,
        sites: rules.map(rule => ({ ...rule })),
        badgeColours: colours,
        keymaps,
        hintRules,
    }
}

form.addEventListener("submit", event => {
    event.preventDefault()
    if (!dirty) return
    setError(keymapsError, null)
    setError(hintRulesError, null)
    setError(escapeKeyError, null)
    setError(customCssError, null)
    if (customCssInput.value.length > MAX_CUSTOM_CSS) {
        setError(
            customCssError,
            `The stylesheet is too large (max ${cssLimitLabel()}).`,
        )
        setStatus("Not saved.", "error")
        return
    }
    const escapeKey = normaliseEscapeKey(escapeKeyInput.value)
    if (!escapeKey) {
        setError(
            escapeKeyError,
            "Use one key: Escape, <C-c> or <C-[>. Alt, Meta and Ctrl+Shift chords are not supported.",
        )
        escapeKeyInput.focus()
        setStatus("Not saved.", "error")
        return
    }
    let patch: Partial<Settings>
    let hintRules: HintRule[]
    try {
        hintRules = parseHintRules(hintRulesInput.value)
    } catch (error) {
        setError(hintRulesError, (error as Error).message)
        setStatus("Not saved.", "error")
        return
    }
    try {
        patch = collect(escapeKey, hintRules)
    } catch (error) {
        setError(keymapsError, (error as Error).message)
        setStatus("Not saved.", "error")
        return
    }
    void saveSettings(patch).then(() => {
        escapeKeyInput.value = escapeKey === " " ? "<Space>" : escapeKey
        updateEscapeKeyHint()
        clearDirty("Saved.")
        setError(keymapsError, null)
        setError(hintRulesError, null)
    })
})

function onEdit(event?: Event): void {
    // The file input only becomes a real edit after the file has been read.
    if (event?.target === customCssFile) {
        schedulePlayground()
        return
    }
    markDirty()
    schedulePlayground()
}

form.addEventListener("input", onEdit)
form.addEventListener("change", onEdit)
escapeKeyInput.addEventListener("input", updateEscapeKeyHint)

type SectionName =
    | "general"
    | "sites"
    | "appearance"
    | "customCss"
    | "keymaps"
    | "hintRules"

/** Restore one section's controls to defaults. This is a form edit, not an
 * immediate save, so unsaved changes in other sections survive. */
function resetSection(section: SectionName): void {
    if (section === "general") {
        const defaults = DEFAULT_SETTINGS
        byId<HTMLInputElement>("enabled").checked = defaults.enabled
        byId<HTMLInputElement>("defaultEnabled").checked =
            defaults.defaultEnabled
        byId<HTMLInputElement>("includeSensitiveFields").checked =
            defaults.includeSensitiveFields
        byId<HTMLInputElement>("blockUnmapped").checked =
            defaults.blockUnmapped
        byId<HTMLInputElement>("escapeReleases").checked =
            defaults.escapeReleases
        byId<HTMLInputElement>("debug").checked = defaults.debug
        escapeKeyInput.value =
            defaults.insertEscapeKey === " "
                ? "<Space>"
                : defaults.insertEscapeKey
        updateEscapeKeyHint()
    } else if (section === "sites") {
        rules = []
        renderSites()
        sitePattern.value = ""
        siteEnabled.value = "true"
        setError(siteError, null)
    } else if (section === "appearance") {
        const defaults = DEFAULT_SETTINGS
        byId<HTMLInputElement>("badgeEnabled").checked = defaults.badgeEnabled
        byId<HTMLSelectElement>("badgePosition").value = defaults.badgePosition
        byId<HTMLInputElement>("badgeShowSuffix").checked =
            defaults.badgeShowSuffix
        byId<HTMLInputElement>("ringEnabled").checked = defaults.ringEnabled
        for (const mode of COLOUR_MODES) {
            const input = colourInputs.get(mode)
            if (!input) continue
            input.value = BADGE_COLOURS[mode]
            const code = input.nextElementSibling
            if (code instanceof HTMLElement) code.textContent = input.value
        }
    } else if (section === "customCss") {
        customCssInput.value = ""
        setError(customCssError, null)
    } else if (section === "keymaps") {
        keymapsInput.value = "{}"
        setError(keymapsError, null)
    } else if (section === "hintRules") {
        hintRulesInput.value = "[]"
        setError(hintRulesError, null)
    }
    markDirty()
    if (status.classList.contains("error"))
        setStatus("Unsaved changes", "unsaved")
    schedulePlayground()
}

document
    .querySelectorAll<HTMLButtonElement>(".section-reset")
    .forEach(button => {
        button.addEventListener("click", () => {
            resetSection(button.dataset.reset as SectionName)
        })
    })

customCssFile.addEventListener("change", async () => {
    setError(customCssError, null)
    const file = customCssFile.files?.[0]
    if (!file) return
    if (file.size > MAX_CUSTOM_CSS) {
        setError(
            customCssError,
            `That file is too large (max ${cssLimitLabel()}).`,
        )
        customCssFile.value = ""
        return
    }
    try {
        const text = await file.text()
        if (text.length > MAX_CUSTOM_CSS) {
            setError(
                customCssError,
                `That stylesheet is too large (max ${cssLimitLabel()}).`,
            )
            customCssFile.value = ""
            return
        }
        customCssInput.value = text
        customCssFile.value = ""
        markDirty()
        schedulePlayground()
    } catch (error) {
        setError(
            customCssError,
            `Could not read the file: ${(error as Error).message}`,
        )
        customCssFile.value = ""
    }
})

byId<HTMLButtonElement>("customCssClear").addEventListener("click", () => {
    customCssInput.value = ""
    setError(customCssError, null)
    markDirty()
    schedulePlayground()
})

byId<HTMLButtonElement>("playground-reset").addEventListener("click", () => {
    try {
        playground.contentWindow?.location.reload()
    } catch (_) {
        playground.src = "playground.html?playground=1"
    }
})

byId<HTMLButtonElement>("site-add").addEventListener("click", addRule)
sitePattern.addEventListener("keydown", event => {
    if (event.key === "Enter") {
        event.preventDefault()
        addRule()
    }
})

byId<HTMLButtonElement>("discard").addEventListener("click", () => {
    if (!dirty) return
    // Re-read the saved in-memory settings into the form. This also clears
    // the dirty marker and the document title.
    render()
    sitePattern.value = ""
    setError(siteError, null)
    setError(keymapsError, null)
    setError(hintRulesError, null)
    setStatus("Changes discarded.")
})

byId<HTMLButtonElement>("reset").addEventListener("click", () => {
    if (!confirm("Reset all Vimceratops settings to their defaults?")) return
    void saveSettings({ ...DEFAULT_SETTINGS }).then(() => {
        render()
        clearDirty("Defaults restored.")
    })
})

// The save bar is sticky, but closing the tab with pending edits should still
// ask before the changes disappear.
window.addEventListener("beforeunload", event => {
    if (!dirty) return
    event.preventDefault()
    event.returnValue = ""
})

void settingsReady.then(render)
