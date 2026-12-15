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

/** How `o`/`O` open a line: a soft line break (Shift+Enter, the default) or a
 * paragraph split (Enter). Chat composers send on Enter, so the soft break is
 * the only safe global default. */
export type OpenLineNewline = "soft" | "paragraph"

export const OPEN_LINE_NEWLINES: OpenLineNewline[] = ["soft", "paragraph"]

export interface SiteRule {
    /** A host (`example.com`), a subdomain suffix (`*.example.com`) or a
     * regex (`/example\.(com|org)/`). */
    pattern: string
    /** Whether the guest activates on matching sites. */
    enabled: boolean
    /** Override the global open-line newline on this site. Absent means the
     * site keeps the default (or its built-in policy). */
    openLineNewline?: OpenLineNewline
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
    /** Key sequence `o`/`O` send to open a line. */
    openLineNewline: OpenLineNewline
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
    /** Show the keys pressed outside insert mode in a small overlay. */
    keycastEnabled: boolean
    /** A user stylesheet injected into enabled pages. Empty means off. */
    customCss: string
    /** Log adapter resolution, commands, mode transitions and warnings to
     * the console. Caught exceptions are always logged. */
    debug: boolean
    /** Advanced map overrides; an empty command removes a mapping. */
    keymaps: KeymapOverrides
}

export const DEFAULT_SETTINGS: Settings = {
    enabled: true,
    defaultEnabled: true,
    sites: [],
    includeSensitiveFields: false,
    blockUnmapped: true,
    openLineNewline: "soft",
    escapeReleases: true,
    insertEscapeKey: "Escape",
    badgeEnabled: true,
    badgePosition: "bottom-right",
    badgeColours: {},
    badgeShowSuffix: true,
    ringEnabled: true,
    keycastEnabled: false,
    customCss: "",
    debug: false,
    keymaps: {},
}

export const BADGE_COLOUR_MODES: Mode[] = [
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
const HOST_BINDING_COMMAND =
    /^tridactyl\.runbinding\s+[A-Za-z0-9_-]{1,32}\s+\S+$/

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

/** The first matching site rule, or null. */
export function siteRuleFor(
    host: string,
    value: Pick<Settings, "sites"> = settings,
): SiteRule | null {
    for (const rule of value.sites || [])
        if (matchesSiteRule(host, rule.pattern)) return rule
    return null
}

/** The open-line override of the first matching site rule, or null. */
export function siteOpenLineNewline(
    host: string,
    value: Pick<Settings, "sites"> = settings,
): OpenLineNewline | null {
    return siteRuleFor(host, value)?.openLineNewline ?? null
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
        HOST_BINDING_COMMAND.test(trimmed)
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

/** Validate the select value for the open-line newline. */
export function normaliseOpenLineNewline(value: unknown): OpenLineNewline | null {
    return typeof value === "string" &&
        (OPEN_LINE_NEWLINES as string[]).includes(value)
        ? value as OpenLineNewline
        : null
}

function sanitizeSites(value: unknown): SiteRule[] {
    if (!Array.isArray(value)) return []
    const rules: SiteRule[] = []
    for (const entry of value) {
        if (!isRecord(entry)) continue
        const pattern = typeof entry.pattern === "string" ? entry.pattern.trim() : ""
        if (!pattern || pattern.length > 500) continue
        if (typeof entry.enabled !== "boolean") continue
        const rule: SiteRule = { pattern, enabled: entry.enabled }
        const newline = normaliseOpenLineNewline(entry.openLineNewline)
        if (newline) rule.openLineNewline = newline
        rules.push(rule)
    }
    return rules
}

function sanitizeColours(value: unknown): Partial<Record<Mode, string>> {
    const colours: Partial<Record<Mode, string>> = {}
    if (!isRecord(value)) return colours
    for (const mode of BADGE_COLOUR_MODES) {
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

/** Options-page sections; each setting belongs to exactly one. */
export type SettingSection =
    | "general"
    | "sites"
    | "appearance"
    | "customCss"
    | "keymaps"

/** How the options page exposes a setting. Simple controls are rendered,
 * collected and reset from the schema; list/colours have dedicated editors. */
export type SettingControl =
    | { kind: "checkbox"; id: string }
    | { kind: "select"; id: string }
    | { kind: "text"; id: string }
    | { kind: "textarea"; id: string }
    | { kind: "list"; id: string }
    | { kind: "colours"; idPrefix: string }

export interface SettingDescriptor<K extends keyof Settings = keyof Settings> {
    section: SettingSection
    control: SettingControl
    /** Validates and normalises a stored value; undefined means "ignore". */
    parse(value: unknown): Settings[K] | undefined
}

export type SettingsSchema = {
    [K in keyof Settings]: SettingDescriptor<K>
}

const parseBoolean = (value: unknown): boolean | undefined =>
    typeof value === "boolean" ? value : undefined

function parseBadgePosition(value: unknown): BadgePosition | undefined {
    return typeof value === "string" &&
        (BADGE_POSITIONS as string[]).includes(value)
        ? value as BadgePosition
        : undefined
}

/** The descriptor table for every setting. Adding a key to `Settings` forces
 * a matching default and schema entry at compile time; the options-page e2e
 * checks that the declared control exists in the form. */
export const SETTINGS_SCHEMA: SettingsSchema = {
    enabled: {
        section: "general",
        control: { kind: "checkbox", id: "enabled" },
        parse: parseBoolean,
    },
    defaultEnabled: {
        section: "general",
        control: { kind: "checkbox", id: "defaultEnabled" },
        parse: parseBoolean,
    },
    sites: {
        section: "sites",
        control: { kind: "list", id: "site-list" },
        parse: value => Array.isArray(value)
            ? sanitizeSites(value)
            : undefined,
    },
    includeSensitiveFields: {
        section: "general",
        control: { kind: "checkbox", id: "includeSensitiveFields" },
        parse: parseBoolean,
    },
    blockUnmapped: {
        section: "general",
        control: { kind: "checkbox", id: "blockUnmapped" },
        parse: parseBoolean,
    },
    openLineNewline: {
        section: "general",
        control: { kind: "select", id: "openLineNewline" },
        parse: value => normaliseOpenLineNewline(value) ?? undefined,
    },
    escapeReleases: {
        section: "general",
        control: { kind: "checkbox", id: "escapeReleases" },
        parse: parseBoolean,
    },
    insertEscapeKey: {
        section: "general",
        control: { kind: "text", id: "insertEscapeKey" },
        parse: value => normaliseEscapeKey(value) ?? undefined,
    },
    badgeEnabled: {
        section: "appearance",
        control: { kind: "checkbox", id: "badgeEnabled" },
        parse: parseBoolean,
    },
    badgePosition: {
        section: "appearance",
        control: { kind: "select", id: "badgePosition" },
        parse: parseBadgePosition,
    },
    badgeColours: {
        section: "appearance",
        control: { kind: "colours", idPrefix: "colour-" },
        parse: value => isRecord(value)
            ? sanitizeColours(value)
            : undefined,
    },
    badgeShowSuffix: {
        section: "appearance",
        control: { kind: "checkbox", id: "badgeShowSuffix" },
        parse: parseBoolean,
    },
    ringEnabled: {
        section: "appearance",
        control: { kind: "checkbox", id: "ringEnabled" },
        parse: parseBoolean,
    },
    keycastEnabled: {
        section: "appearance",
        control: { kind: "checkbox", id: "keycastEnabled" },
        parse: parseBoolean,
    },
    customCss: {
        section: "customCss",
        control: { kind: "textarea", id: "customCss" },
        parse: value => typeof value === "string" &&
            value.length <= MAX_CUSTOM_CSS
            ? value
            : undefined,
    },
    debug: {
        section: "general",
        control: { kind: "checkbox", id: "debug" },
        parse: parseBoolean,
    },
    keymaps: {
        section: "keymaps",
        control: { kind: "textarea", id: "keymaps" },
        parse: value => isRecord(value)
            ? sanitizeKeymaps(value)
            : undefined,
    },
}

/** Keep only known keys with the right types. Absent or invalid keys are
 * ignored, so they keep their current value. */
export function sanitizeSettings(value: unknown): Partial<Settings> {
    if (!isRecord(value)) return {}
    const result: Partial<Settings> = {}
    for (const key of Object.keys(SETTINGS_SCHEMA) as (keyof Settings)[]) {
        const parse = SETTINGS_SCHEMA[key].parse as (
            input: unknown,
        ) => unknown
        const clean = parse(value[key])
        if (clean !== undefined) (result as any)[key] = clean
    }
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
