/** Options page: reads and writes the guest settings.
 *
 * The form is deliberately plain DOM: the extension has no UI framework and
 * the page only needs to stay in sync with `src/settings.ts`.
 */

import { Mode } from "./state"
import { BADGE_COLOURS, BADGE_LABELS, textColourFor } from "./theme"
import {
    DEFAULT_SETTINGS,
    KEYMAP_MODES,
    KeymapOverrides,
    MAX_CUSTOM_CSS,
    Settings,
    SiteRule,
    isValidMapKey,
    normaliseEscapeKey,
    normaliseOpenLineNewline,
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
const siteNewline = byId<HTMLSelectElement>("site-newline")
const siteError = byId<HTMLParagraphElement>("site-error")
const siteList = byId<HTMLUListElement>("site-list")
const openLineNewlineSelect = byId<HTMLSelectElement>("openLineNewline")
const keymapsInput = byId<HTMLTextAreaElement>("keymaps")
const keymapsError = byId<HTMLParagraphElement>("keymaps-error")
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
        openLineNewline:
            normaliseOpenLineNewline(openLineNewlineSelect.value) ??
            DEFAULT_SETTINGS.openLineNewline,
        escapeReleases: byId<HTMLInputElement>("escapeReleases").checked,
        debug: byId<HTMLInputElement>("debug").checked,
        badgeEnabled: byId<HTMLInputElement>("badgeEnabled").checked,
        badgePosition: byId<HTMLSelectElement>("badgePosition")
            .value as Settings["badgePosition"],
        badgeShowSuffix: byId<HTMLInputElement>("badgeShowSuffix").checked,
        ringEnabled: byId<HTMLInputElement>("ringEnabled").checked,
        keycastEnabled: byId<HTMLInputElement>("keycastEnabled").checked,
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

        const newline = document.createElement("select")
        newline.title = "Open-line newline for this site"
        for (const [value, label] of [
            ["", "Default newline"],
            ["soft", "Soft line break"],
            ["paragraph", "Paragraph"],
        ] as const) {
            const option = document.createElement("option")
            option.value = value
            option.textContent = label
            newline.append(option)
        }
        newline.value = rule.openLineNewline ?? ""
        newline.addEventListener("change", () => {
            const value = normaliseOpenLineNewline(newline.value)
            if (value) rule.openLineNewline = value
            else delete rule.openLineNewline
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

        item.append(pattern, toggle, newline, remove)
        siteList.append(item)
    }
}

function editIcon(): SVGSVGElement {
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg")
    svg.setAttribute("viewBox", "0 0 16 16")
    svg.setAttribute("class", "colour-edit")
    svg.setAttribute("aria-hidden", "true")
    const path = document.createElementNS("http://www.w3.org/2000/svg", "path")
    path.setAttribute(
        "d",
        "M12.146.146a.5.5 0 0 1 .708 0l3 3a.5.5 0 0 1 0 .708l-10 10a.5.5 0 0 1-.168.11l-5 2a.5.5 0 0 1-.65-.65l2-5a.5.5 0 0 1 .11-.168l10-10zM11.207 2.5 13.5 4.793 14.793 3.5 12.5 1.207 11.207 2.5zm1.586 3L10.5 3.207 4 9.707V10h.5a.5.5 0 0 1 .5.5v.5h.5a.5.5 0 0 1 .5.5v.5h.293l6.5-6.5zm-9.761 5.175-.106.106-1.528 3.821 3.821-1.528.106-.106A.5.5 0 0 1 5 12.5V12h-.5a.5.5 0 0 1-.5-.5V11h-.5a.5.5 0 0 1-.468-.325z",
    )
    svg.append(path)
    return svg
}

function renderColours(): void {
    const container = byId<HTMLDivElement>("badge-colours")
    container.replaceChildren()
    colourInputs.clear()
    for (const mode of COLOUR_MODES) {
        const row = document.createElement("div")
        row.className = "colour-row"

        // The native picker stays in the DOM (and keeps its id for tests and
        // for programmatic updates) but is invisible; the badge chip is the
        // visible control.
        const input = document.createElement("input")
        input.type = "color"
        input.id = `colour-${mode}`
        input.className = "colour-input"
        input.value = settings.badgeColours[mode] ?? BADGE_COLOURS[mode]
        // The chip is the keyboard/AT control; the native picker only needs
        // to exist so `.click()` can open it and input events can update it.
        input.tabIndex = -1
        input.setAttribute(
            "aria-label",
            `${MODE_LABELS[mode]} badge colour`,
        )

        const chip = document.createElement("button")
        chip.type = "button"
        chip.className = "colour-chip"
        chip.title = `Change the ${MODE_LABELS[mode].toLowerCase()} badge colour`
        chip.textContent = `VIM ${BADGE_LABELS[mode]}`
        chip.append(editIcon())
        chip.addEventListener("click", () => input.click())

        // Same contrast rule as the real badge, so the chip previews the
        // result while the picker is open.
        const paint = (): void => {
            chip.style.background = input.value
            chip.style.color = textColourFor(input.value)
        }
        paint()
        input.addEventListener("input", paint)

        colourInputs.set(mode, input)
        row.append(input, chip)
        container.append(row)
    }
}

function render(): void {
    byId<HTMLInputElement>("enabled").checked = settings.enabled
    byId<HTMLInputElement>("defaultEnabled").checked = settings.defaultEnabled
    byId<HTMLInputElement>("includeSensitiveFields").checked =
        settings.includeSensitiveFields
    byId<HTMLInputElement>("blockUnmapped").checked = settings.blockUnmapped
    openLineNewlineSelect.value = settings.openLineNewline
    byId<HTMLInputElement>("escapeReleases").checked = settings.escapeReleases
    byId<HTMLInputElement>("debug").checked = settings.debug
    byId<HTMLInputElement>("badgeEnabled").checked = settings.badgeEnabled
    byId<HTMLSelectElement>("badgePosition").value = settings.badgePosition
    byId<HTMLInputElement>("badgeShowSuffix").checked = settings.badgeShowSuffix
    byId<HTMLInputElement>("ringEnabled").checked = settings.ringEnabled
    byId<HTMLInputElement>("keycastEnabled").checked = settings.keycastEnabled
    customCssInput.value = settings.customCss ?? ""
    keymapsInput.value = JSON.stringify(settings.keymaps ?? {}, null, 2)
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
    const rule: SiteRule = { pattern, enabled: siteEnabled.value === "true" }
    const newline = normaliseOpenLineNewline(siteNewline.value)
    if (newline) rule.openLineNewline = newline
    rules.push(rule)
    sitePattern.value = ""
    siteNewline.value = ""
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

function collect(insertEscapeKey: string): Partial<Settings> {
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
        openLineNewline:
            normaliseOpenLineNewline(openLineNewlineSelect.value) ??
            DEFAULT_SETTINGS.openLineNewline,
        escapeReleases: byId<HTMLInputElement>("escapeReleases").checked,
        insertEscapeKey,
        debug: byId<HTMLInputElement>("debug").checked,
        badgeEnabled: byId<HTMLInputElement>("badgeEnabled").checked,
        badgePosition: byId<HTMLSelectElement>("badgePosition")
            .value as Settings["badgePosition"],
        badgeShowSuffix: byId<HTMLInputElement>("badgeShowSuffix").checked,
        ringEnabled: byId<HTMLInputElement>("ringEnabled").checked,
        keycastEnabled: byId<HTMLInputElement>("keycastEnabled").checked,
        customCss: customCssInput.value,
        sites: rules.map(rule => ({ ...rule })),
        badgeColours: colours,
        keymaps,
    }
}

form.addEventListener("submit", event => {
    event.preventDefault()
    if (!dirty) return
    setError(keymapsError, null)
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
    try {
        patch = collect(escapeKey)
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
    })
})

function onEdit(event?: Event): void {
    // The file input only becomes a real edit after the file has been read.
    if (event?.target === customCssFile) {
        schedulePlayground()
        return
    }
    // The draft controls for a new site rule are not part of the saved form
    // until Add rule appends them to the list.
    if (
        event?.target === sitePattern ||
        event?.target === siteEnabled ||
        event?.target === siteNewline
    ) {
        return
    }
    markDirty()
    schedulePlayground()
}

form.addEventListener("input", onEdit)
form.addEventListener("change", onEdit)
escapeKeyInput.addEventListener("input", updateEscapeKeyHint)

type SectionName = "general" | "sites" | "appearance" | "customCss" | "keymaps"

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
        openLineNewlineSelect.value = defaults.openLineNewline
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
        siteNewline.value = ""
        setError(siteError, null)
    } else if (section === "appearance") {
        const defaults = DEFAULT_SETTINGS
        byId<HTMLInputElement>("badgeEnabled").checked = defaults.badgeEnabled
        byId<HTMLSelectElement>("badgePosition").value = defaults.badgePosition
        byId<HTMLInputElement>("badgeShowSuffix").checked =
            defaults.badgeShowSuffix
        byId<HTMLInputElement>("ringEnabled").checked = defaults.ringEnabled
        byId<HTMLInputElement>("keycastEnabled").checked =
            defaults.keycastEnabled
        for (const mode of COLOUR_MODES) {
            const input = colourInputs.get(mode)
            if (!input) continue
            input.value = BADGE_COLOURS[mode]
            // The chip repaints through the same listener as a manual pick.
            input.dispatchEvent(new Event("input", { bubbles: true }))
        }
    } else if (section === "customCss") {
        customCssInput.value = ""
        setError(customCssError, null)
    } else if (section === "keymaps") {
        keymapsInput.value = "{}"
        setError(keymapsError, null)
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
