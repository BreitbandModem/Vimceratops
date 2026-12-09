/** Guest settings, stored in `browser.storage.local`.
 *
 * `settings` is the synchronous in-memory copy every caller reads. Storage is
 * loaded once at content-script start (`settingsReady`) and changes are
 * mirrored back through `storage.onChanged`, so the options page can update a
 * live tab without a reload. Only keys that are present and valid in storage
 * are applied: new defaults reach existing users, and the test harness can
 * override fields without writing a full settings object.
 */

import { Mode } from "./state"
import { normaliseKeyToken, tokenizeMapKey } from "./keys"

export type BadgePosition =
    | "bottom-right"
    | "bottom-left"
    | "top-right"
    | "top-left"

export interface SiteRule {
    /** A host (`example.com`), a subdomain suffix (`*.example.com`) or a
     * regex (`/example\.(com|org)/`). */
    pattern: string
    /** Whether the guest activates on matching sites. */
    enabled: boolean
}

/** A site-specific default for the visual-mode Tridactyl hint. Rules are
 * ordered and the first matching pattern wins, using the same syntax as
 * `SiteRule.pattern`. */
export interface HintRule {
    pattern: string
    /** CSS selector to hint instead of the default hintables. */
    selector?: string
    /** CSS selector to exclude. */
    excludeSelector?: string
    /** Only hint elements whose text matches this string. */
    textFilter?: string
    /** With a selector, also hint the default hintables (`-C` instead of
     * `-c`). Defaults to false. */
    includeDefaultHintables?: boolean
}

export type KeymapOverrides = Partial<Record<Mode, Record<string, string>>>

export interface Settings {
    /** Global kill switch. */
    enabled: boolean
    /** Policy for sites without a matching rule. */
    defaultEnabled: boolean
    /** Ordered site rules; the first match wins. */
    sites: SiteRule[]
    /** Opt in to password, payment and autocomplete-hinted fields. */
    includeSensitiveFields: boolean
    /** Swallow unmapped editing keys in normal mode. */
    blockUnmapped: boolean
    /** Second Escape in normal blurs the editor back to the page. */
    escapeReleases: boolean
    /** Key that leaves insert mode. Remap it to pass Escape through to the
     * page while editing. */
    insertEscapeKey: string
    badgeEnabled: boolean
    badgePosition: BadgePosition
    /** Per-mode override of the default badge background. */
    badgeColours: Partial<Record<Mode, string>>
    /** Show pending keys and counts in the badge. */
    badgeShowSuffix: boolean
    /** Draw a mode-coloured ring around the focused editor. */
    ringEnabled: boolean
    /** A user stylesheet injected into enabled pages. Empty means off. */
    customCss: string
    /** Log activation, release and mode transitions to the console. */
    debug: boolean
    /** Advanced map overrides; an empty command removes a mapping. */
    keymaps: KeymapOverrides
    /** Ordered per-site rules for the default visual-mode hint. */
    hintRules: HintRule[]
}

export const DEFAULT_SETTINGS: Settings = {
    enabled: true,
    defaultEnabled: true,
    sites: [],
    includeSensitiveFields: false,
    blockUnmapped: true,
    escapeReleases: true,
    insertEscapeKey: "Escape",
    badgeEnabled: true,
    badgePosition: "bottom-right",
    badgeColours: {},
    badgeShowSuffix: true,
    ringEnabled: true,
    customCss: "",
    debug: false,
    keymaps: {},
    hintRules: [],
}

const MODES: Mode[] = [
    "insert",
    "normal",
    "visual",
    "visualline",
    "operator",
    "char",
]
export const KEYMAP_MODES: Mode[] = [
    "insert",
    "normal",
    "visual",
    "visualline",
    "operator",
]
const BADGE_POSITIONS: BadgePosition[] = [
    "bottom-right",
    "bottom-left",
    "top-right",
    "top-left",
]
const COLOUR = /^#(?:[0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i
const MODE_COMMAND = /^mode\s+(insert|normal|visual|visualline|operator|char)$/
const PROMPT_COMMAND = /^prompt_search\s+(forward|backward)$/
const VIM_COMMAND = /^vim\.[A-Za-z0-9_]+(?:\s.*)?$/
const HOST_COMMAND =
    /^tridactyl\.(?:hint|runbinding\s+[A-Za-z0-9_-]{1,32}\s+\S+)$/

export const SETTINGS_STORAGE_KEY = "settings"

/** Maximum size of a user stylesheet, in characters. Large enough for a full
 * theme and small enough to keep `browser.storage.local` comfortable. */
export const MAX_CUSTOM_CSS = 256 * 1024

export const settings: Settings = clone(DEFAULT_SETTINGS)

function clone(value: Settings): Settings {
    const keymaps: KeymapOverrides = {}
    for (const [mode, map] of Object.entries(value.keymaps || {}))
        keymaps[mode as Mode] = { ...map }
    return {
        ...value,
        sites: (value.sites || []).map(rule => ({ ...rule })),
        badgeColours: { ...(value.badgeColours || {}) },
        keymaps,
        hintRules: (value.hintRules || []).map(rule => ({ ...rule })),
    }
}

/** A trimmed, lower-case host. Patterns are matched against it, not the full
 * URL, so query strings and paths cannot change the decision. */
export function normaliseHost(host: string): string {
    return (host || "").trim().toLowerCase().replace(/\.$/, "")
}

/** Whether `host` matches one site pattern.
 *
 * - `/regex/flags` is a JavaScript regex tested against the host.
 * - `*.example.com` matches example.com and its subdomains.
 * - `example.com` matches that host exactly.
 * - A pasted URL (`https://example.com/x`) is reduced to its hostname.
 */
export function matchesSiteRule(host: string, pattern: string): boolean {
    const value = normaliseHost(host)
    const raw = (pattern || "").trim()
    if (!raw || !value) return false

    if (raw.length > 2 && raw.startsWith("/")) {
        const end = raw.lastIndexOf("/")
        if (end > 0) {
            const patternFlags = raw.slice(end + 1)
            if (!/^[a-z]*$/.test(patternFlags)) return false
            try {
                return new RegExp(raw.slice(1, end), patternFlags).test(value)
            } catch (_) {
                return false
            }
        }
    }

    let candidate = raw
    if (/^[a-z][a-z0-9+.-]*:\/\//i.test(candidate)) {
        try {
            candidate = new URL(candidate).hostname
        } catch (_) {
            return false
        }
    }
    candidate = normaliseHost(candidate)
    if (candidate.startsWith("*.")) {
        const suffix = candidate.slice(2).replace(/^\./, "")
        return !!suffix && (value === suffix || value.endsWith(`.${suffix}`))
    }
    return value === candidate
}

export function isEnabledFor(
    host: string,
    value: Pick<Settings, "enabled" | "defaultEnabled" | "sites"> = settings,
): boolean {
    if (!value.enabled) return false
    for (const rule of value.sites || [])
        if (matchesSiteRule(host, rule.pattern)) return rule.enabled
    return value.defaultEnabled
}

/** The first hint rule matching `host`, or null when the default hint applies.
 * Rules use the same ordered first-match policy as site rules. */
export function hintRuleFor(
    host: string,
    value: Pick<Settings, "hintRules"> = settings,
): HintRule | null {
    for (const rule of value.hintRules || [])
        if (matchesSiteRule(host, rule.pattern)) return rule
    return null
}

// ------------------------------------------------------------ validation

/** Validate and normalise the insert-mode escape key. Returns null for empty
 * input, multi-key values and Alt/Meta chords (the content script passes
 * those through to the browser by design). */
export function normaliseEscapeKey(value: unknown): string | null {
    if (typeof value !== "string") return null
    const token = normaliseKeyToken(value)
    if (!token) return null
    // These chords are passed through by the key handler, or would never
    // match the token the browser produces.
    if (/^<(?:A|M)-/.test(token) || /^<C-S-/.test(token)) return null
    return token
}

/** Validate the command half of a keymap entry. An empty command is valid and
 * means "remove this mapping". Returns an error message or null. */
export function validateKeymapCommand(command: string): string | null {
    const trimmed = (command || "").trim()
    if (!trimmed) return null
    if (trimmed.startsWith("composite ")) {
        const parts = trimmed
            .slice("composite ".length)
            .split(";")
            .map(part => part.trim())
            .filter(Boolean)
        if (!parts.length) return "composite needs at least one command"
        for (const part of parts) {
            const error = validateKeymapCommand(part)
            if (error) return error
        }
        return null
    }
    if (
        MODE_COMMAND.test(trimmed) ||
        PROMPT_COMMAND.test(trimmed) ||
        VIM_COMMAND.test(trimmed) ||
        HOST_COMMAND.test(trimmed)
    )
        return null
    return `unknown command: ${trimmed}`
}

export function isValidMapKey(key: string): boolean {
    return typeof key === "string" && key.length > 0 && tokenizeMapKey(key).length > 0
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return !!value && typeof value === "object" && !Array.isArray(value)
}

function sanitizeSites(value: unknown): SiteRule[] {
    if (!Array.isArray(value)) return []
    const rules: SiteRule[] = []
    for (const entry of value) {
        if (!isRecord(entry)) continue
        const pattern = typeof entry.pattern === "string" ? entry.pattern.trim() : ""
        if (!pattern || pattern.length > 500) continue
        if (typeof entry.enabled !== "boolean") continue
        rules.push({ pattern, enabled: entry.enabled })
    }
    return rules
}

/** Maximum number of hint rules and length of one selector/filter value. */
export const MAX_HINT_RULES = 50
export const MAX_HINT_VALUE = 256

function optionalHintValue(value: unknown): string | undefined {
    if (typeof value !== "string") return undefined
    const trimmed = value.trim()
    if (!trimmed || trimmed.length > MAX_HINT_VALUE) return undefined
    return trimmed
}

function sanitizeHintRules(value: unknown): HintRule[] {
    if (!Array.isArray(value)) return []
    const rules: HintRule[] = []
    for (const entry of value.slice(0, MAX_HINT_RULES)) {
        if (!isRecord(entry)) continue
        const pattern =
            typeof entry.pattern === "string" ? entry.pattern.trim() : ""
        if (!pattern || pattern.length > 500) continue
        const rule: HintRule = { pattern }
        const selector = optionalHintValue(entry.selector)
        const excludeSelector = optionalHintValue(entry.excludeSelector)
        const textFilter = optionalHintValue(entry.textFilter)
        if (selector) rule.selector = selector
        if (excludeSelector) rule.excludeSelector = excludeSelector
        if (textFilter) rule.textFilter = textFilter
        if (typeof entry.includeDefaultHintables === "boolean")
            rule.includeDefaultHintables = entry.includeDefaultHintables
        // A pattern-only rule is a no-op; it would just run the plain hint.
        if (!selector && !excludeSelector && !textFilter) continue
        rules.push(rule)
    }
    return rules
}

function sanitizeColours(value: unknown): Partial<Record<Mode, string>> {
    const colours: Partial<Record<Mode, string>> = {}
    if (!isRecord(value)) return colours
    for (const mode of MODES) {
        const colour = value[mode]
        if (typeof colour === "string" && COLOUR.test(colour.trim()))
            colours[mode] = colour.trim()
    }
    return colours
}

function sanitizeKeymaps(value: unknown): KeymapOverrides {
    const keymaps: KeymapOverrides = {}
    if (!isRecord(value)) return keymaps
    for (const mode of KEYMAP_MODES) {
        const map = value[mode]
        if (!isRecord(map)) continue
        const clean: Record<string, string> = {}
        for (const [key, command] of Object.entries(map)) {
            if (!isValidMapKey(key) || typeof command !== "string") continue
            const trimmed = command.trim()
            if (trimmed && validateKeymapCommand(trimmed)) continue
            clean[key] = trimmed
        }
        keymaps[mode] = clean
    }
    return keymaps
}

/** Keep only known keys with the right types. Absent or invalid keys are
 * ignored, so they keep their current value. */
export function sanitizeSettings(value: unknown): Partial<Settings> {
    if (!isRecord(value)) return {}
    const result: Partial<Settings> = {}
    const booleans = [
        "enabled",
        "defaultEnabled",
        "includeSensitiveFields",
        "blockUnmapped",
        "escapeReleases",
        "badgeEnabled",
        "badgeShowSuffix",
        "ringEnabled",
        "debug",
    ] as const
    for (const key of booleans)
        if (typeof value[key] === "boolean") result[key] = value[key]

    if (Array.isArray(value.sites)) result.sites = sanitizeSites(value.sites)
    if (
        typeof value.badgePosition === "string" &&
        (BADGE_POSITIONS as string[]).includes(value.badgePosition)
    )
        result.badgePosition = value.badgePosition as BadgePosition
    if (isRecord(value.badgeColours))
        result.badgeColours = sanitizeColours(value.badgeColours)
    if (isRecord(value.keymaps))
        result.keymaps = sanitizeKeymaps(value.keymaps)
    if (Array.isArray(value.hintRules))
        result.hintRules = sanitizeHintRules(value.hintRules)
    if (
        typeof value.customCss === "string" &&
        value.customCss.length <= MAX_CUSTOM_CSS
    )
        result.customCss = value.customCss
    const escapeKey = normaliseEscapeKey(value.insertEscapeKey)
    if (escapeKey) result.insertEscapeKey = escapeKey
    return result
}

// -------------------------------------------------------------- runtime

const listeners = new Set<() => void>()

/** Subscribe to in-memory settings changes. There is no unsubscribe need at
 * the moment: the content script and keymap builder live for the page. */
export function onSettingsChanged(listener: () => void): void {
    listeners.add(listener)
}

function notify(): void {
    for (const listener of listeners) {
        try {
            listener()
        } catch (error) {
            console.error("[vimceratops] settings listener failed", error)
        }
    }
}

/** Apply a stored or partial value in memory without writing it back. */
export function applyStored(value: unknown): void {
    const clean = sanitizeSettings(value)
    const keys = Object.keys(clean) as (keyof Settings)[]
    if (!keys.length) return
    for (const key of keys) (settings as any)[key] = (clean as any)[key]
    notify()
}

/** Restore defaults in memory (used when the stored key is removed). */
export function resetSettings(): void {
    Object.assign(settings, clone(DEFAULT_SETTINGS))
    notify()
}

function storageArea(): any {
    try {
        if (typeof browser === "undefined") return null
        return browser.storage?.local ?? null
    } catch (_) {
        return null
    }
}

/** `onChanged` lives on the storage namespace, not on the StorageArea. */
function storageChanged(): any {
    try {
        if (typeof browser === "undefined") return null
        return browser.storage?.onChanged ?? null
    } catch (_) {
        return null
    }
}

declare const browser: any

/** Persist a patch and apply it to the live object. */
export async function saveSettings(patch: Partial<Settings>): Promise<void> {
    applyStored(patch)
    const storage = storageArea()
    if (!storage) return
    try {
        await storage.set({ [SETTINGS_STORAGE_KEY]: clone(settings) })
    } catch (error) {
        console.error("[vimceratops] could not save settings", error)
    }
}

async function initialise(): Promise<void> {
    const storage = storageArea()
    if (!storage) return
    try {
        const stored = await storage.get(SETTINGS_STORAGE_KEY)
        if (stored && SETTINGS_STORAGE_KEY in stored)
            applyStored(stored[SETTINGS_STORAGE_KEY])
    } catch (_) {
        // Unavailable storage leaves the defaults in place.
    }
    const changed = storageChanged()
    if (!changed) return
    try {
        changed.addListener(
            (changes: Record<string, any>, area: string) => {
                if (area !== "local" || !changes[SETTINGS_STORAGE_KEY]) return
                const change = changes[SETTINGS_STORAGE_KEY]
                if (change.newValue === undefined) resetSettings()
                else applyStored(change.newValue)
            },
        )
    } catch (_) {
        // Not a webextension context (unit tests).
    }
}

/** Resolves after the first storage read. The content script delays boot
 * until then so a denied site never flashes the layer. */
export const settingsReady: Promise<void> = initialise()
