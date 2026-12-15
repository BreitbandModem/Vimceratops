import {
    DEFAULT_SETTINGS,
    MAX_CUSTOM_CSS,
    SETTINGS_SCHEMA,
    applyStored,
    isEnabledFor,
    matchesSiteRule,
    normaliseEscapeKey,
    normaliseOpenLineNewline,
    resetSettings,
    sanitizeSettings,
    settings,
    siteOpenLineNewline,
    validateKeymapCommand,
} from "../src/settings"
import { normaliseKeyToken } from "../src/keys"

afterEach(() => resetSettings())

describe("settings schema", () => {
    test("declares one descriptor for every default setting", () => {
        expect(Object.keys(SETTINGS_SCHEMA).sort()).toEqual(
            Object.keys(DEFAULT_SETTINGS).sort(),
        )
    })

    test("uses unique control ids across the options form", () => {
        const ids = Object.values(SETTINGS_SCHEMA).map(({ control }) =>
            control.kind === "colours" ? control.idPrefix : control.id,
        )
        expect(new Set(ids).size).toBe(ids.length)
    })

    test("every parser accepts its default and rejects a wrong type", () => {
        for (const [key, descriptor] of Object.entries(SETTINGS_SCHEMA)) {
            const value = DEFAULT_SETTINGS[key as keyof typeof DEFAULT_SETTINGS]
            expect(descriptor.parse(value)).toEqual(value)
            expect(descriptor.parse(123)).toBeUndefined()
            expect(descriptor.parse(null)).toBeUndefined()
        }
    })

    test("sanitizeSettings derives its keys from the schema", () => {
        expect(
            Object.keys(sanitizeSettings({ ...DEFAULT_SETTINGS })).sort(),
        ).toEqual(Object.keys(SETTINGS_SCHEMA).sort())
    })
})

describe("site matching", () => {
    test("matches an exact host, case-insensitively", () => {
        expect(matchesSiteRule("example.com", "example.com")).toBe(true)
        expect(matchesSiteRule("Example.COM", "example.com")).toBe(true)
        expect(matchesSiteRule("example.com", "other.com")).toBe(false)
    })

    test("a bare host does not match its subdomains", () => {
        expect(matchesSiteRule("docs.example.com", "example.com")).toBe(false)
    })

    test("*.host matches the domain and its subdomains", () => {
        expect(matchesSiteRule("example.com", "*.example.com")).toBe(true)
        expect(matchesSiteRule("docs.example.com", "*.example.com")).toBe(true)
        expect(matchesSiteRule("notexample.com", "*.example.com")).toBe(false)
        expect(matchesSiteRule("example.com.evil.test", "*.example.com")).toBe(
            false,
        )
    })

    test("accepts regex patterns with flags", () => {
        expect(matchesSiteRule("docs.google.com", "/google\\.com$/")).toBe(
            true,
        )
        expect(
            matchesSiteRule("DOCS.GOOGLE.COM", "/google\\.com$/i"),
        ).toBe(true)
        expect(matchesSiteRule("example.org", "/example\\.(com|org)$/")).toBe(
            true,
        )
    })

    test("invalid regex and empty patterns never match", () => {
        expect(matchesSiteRule("example.com", "/[/")).toBe(false)
        expect(matchesSiteRule("example.com", "")).toBe(false)
        expect(matchesSiteRule("", "example.com")).toBe(false)
    })

    test("reduces a pasted URL to its host", () => {
        expect(
            matchesSiteRule("docs.example.com", "https://docs.example.com/x"),
        ).toBe(true)
    })
})

describe("isEnabledFor", () => {
    const policy = (
        overrides: Partial<typeof settings> = {},
    ): typeof settings => ({
        ...settings,
        ...overrides,
    })

    test("uses the default policy when no rule matches", () => {
        expect(
            isEnabledFor(
                "example.com",
                policy({ defaultEnabled: true, sites: [] }),
            ),
        ).toBe(true)
        expect(
            isEnabledFor(
                "example.com",
                policy({ defaultEnabled: false, sites: [] }),
            ),
        ).toBe(false)
    })

    test("the first matching rule wins", () => {
        const value = policy({
            defaultEnabled: true,
            sites: [
                { pattern: "docs.google.com", enabled: false },
                { pattern: "*.google.com", enabled: true },
            ],
        })
        expect(isEnabledFor("docs.google.com", value)).toBe(false)
        expect(isEnabledFor("mail.google.com", value)).toBe(true)
    })

    test("the global switch overrides an enabled site rule", () => {
        expect(
            isEnabledFor(
                "example.com",
                policy({
                    enabled: false,
                    defaultEnabled: true,
                    sites: [{ pattern: "example.com", enabled: true }],
                }),
            ),
        ).toBe(false)
    })
})

describe("sanitizeSettings", () => {
    test("ignores unknown keys and wrong types", () => {
        expect(
            sanitizeSettings({
                enabled: "yes",
                unknown: true,
                sites: "example.com",
            }),
        ).toEqual({})
    })

    test("keeps only valid site rules", () => {
        expect(
            sanitizeSettings({
                sites: [
                    { pattern: "example.com", enabled: false },
                    { pattern: "", enabled: true },
                    { pattern: "other.com", enabled: "no" },
                ],
            }).sites,
        ).toEqual([{ pattern: "example.com", enabled: false }])
    })

    test("validates the open-line newline", () => {
        expect(sanitizeSettings({ openLineNewline: "paragraph" }).openLineNewline)
            .toBe("paragraph")
        expect(sanitizeSettings({ openLineNewline: "soft" }).openLineNewline)
            .toBe("soft")
        expect(sanitizeSettings({ openLineNewline: "hard" }).openLineNewline)
            .toBeUndefined()
        expect(normaliseOpenLineNewline("paragraph")).toBe("paragraph")
        expect(normaliseOpenLineNewline("")).toBeNull()
    })

    test("keeps a valid per-site newline override", () => {
        expect(
            sanitizeSettings({
                sites: [
                    { pattern: "example.com", enabled: true, openLineNewline: "paragraph" },
                    { pattern: "other.com", enabled: true, openLineNewline: "nope" },
                ],
            }).sites,
        ).toEqual([
            { pattern: "example.com", enabled: true, openLineNewline: "paragraph" },
            { pattern: "other.com", enabled: true },
        ])
    })

    test("resolves the open-line newline from the first matching rule", () => {
        const value = {
            sites: [
                { pattern: "*.example.com", enabled: true, openLineNewline: "paragraph" as const },
                { pattern: "example.com", enabled: true, openLineNewline: "soft" as const },
            ],
        }
        expect(siteOpenLineNewline("docs.example.com", value)).toBe("paragraph")
        expect(siteOpenLineNewline("example.com", value)).toBe("paragraph")
        expect(siteOpenLineNewline("other.com", value)).toBeNull()
    })

    test("validates the badge position and colours", () => {
        const clean = sanitizeSettings({
            badgePosition: "middle",
            badgeColours: {
                normal: "#ff0000",
                insert: "red",
                visual: "#0f0",
            },
        })
        expect(clean.badgePosition).toBeUndefined()
        expect(clean.badgeColours).toEqual({
            normal: "#ff0000",
            visual: "#0f0",
        })
    })

    test("drops invalid keymap entries but keeps removals", () => {
        const clean = sanitizeSettings({
            keymaps: {
                normal: {
                    j: "vim.next_line",
                    x: "not-a-command",
                    q: "",
                    "": "vim.forward_char",
                },
                visual: { d: "vim.operator_start d" },
                unknown: { d: "vim.operator_start d" },
            },
        })
        expect(clean.keymaps).toEqual({
            normal: { j: "vim.next_line", q: "" },
            visual: { d: "vim.operator_start d" },
        })
    })
})

describe("host binding commands", () => {
    test("accepts tridactyl.runbinding with a context and key", () => {
        expect(
            validateKeymapCommand("tridactyl.runbinding visual f"),
        ).toBeNull()
        expect(
            validateKeymapCommand("tridactyl.runbinding visualline <C-a>"),
        ).toBeNull()
    })

    test("rejects malformed host binding commands", () => {
        expect(validateKeymapCommand("tridactyl.runbinding visual")).not.toBeNull()
        expect(
            validateKeymapCommand("tridactyl.runbinding ../visual f"),
        ).not.toBeNull()
        expect(validateKeymapCommand("tridactyl.hint")).not.toBeNull()
    })

    test("keeps host bindings in keymap overrides", () => {
        expect(
            sanitizeSettings({
                keymaps: {
                    visual: { f: "tridactyl.runbinding visual f" },
                },
            }).keymaps,
        ).toEqual({
            visual: { f: "tridactyl.runbinding visual f" },
        })
    })
})

describe("applyStored", () => {
    test("merges only the keys that are present", () => {
        applyStored({ enabled: false })
        expect(settings.enabled).toBe(false)
        expect(settings.defaultEnabled).toBe(
            DEFAULT_SETTINGS.defaultEnabled,
        )
        expect(settings.blockUnmapped).toBe(DEFAULT_SETTINGS.blockUnmapped)
    })

    test("resetSettings restores the defaults", () => {
        applyStored({ enabled: false, sites: [{ pattern: "x.com", enabled: false }] })
        resetSettings()
        expect(settings.enabled).toBe(true)
        expect(settings.sites).toEqual([])
    })
})

describe("insert escape key", () => {
    test("normalises named keys, chords and single characters", () => {
        expect(normaliseKeyToken("Escape")).toBe("Escape")
        expect(normaliseKeyToken("escape")).toBe("Escape")
        expect(normaliseKeyToken("<Escape>")).toBe("Escape")
        expect(normaliseKeyToken("Esc")).toBe("Escape")
        expect(normaliseKeyToken("<C-c>")).toBe("<C-c>")
        expect(normaliseKeyToken("<C-[>")).toBe("<C-[>")
        expect(normaliseKeyToken("<Space>")).toBe(" ")
        expect(normaliseKeyToken(" ")).toBe(" ")
        expect(normaliseKeyToken("f1")).toBe("F1")
        expect(normaliseKeyToken("j")).toBe("j")
    })

    test("rejects empty values and multi-key sequences", () => {
        expect(normaliseKeyToken("")).toBeNull()
        expect(normaliseKeyToken("   ")).toBeNull()
        expect(normaliseKeyToken("gg")).toBeNull()
    })

    test("rejects Alt and Meta chords", () => {
        expect(normaliseEscapeKey("<A-x>")).toBeNull()
        expect(normaliseEscapeKey("<M-x>")).toBeNull()
        expect(normaliseEscapeKey("<C-S-x>")).toBeNull()
        expect(normaliseEscapeKey(42)).toBeNull()
    })

    test("defaults to Escape", () => {
        expect(DEFAULT_SETTINGS.insertEscapeKey).toBe("Escape")
    })

    test("sanitises the stored value", () => {
        expect(
            sanitizeSettings({ insertEscapeKey: "<C-c>" }).insertEscapeKey,
        ).toBe("<C-c>")
        expect(
            sanitizeSettings({ insertEscapeKey: "<Escape>" }).insertEscapeKey,
        ).toBe("Escape")
        expect(
            sanitizeSettings({ insertEscapeKey: "gg" }).insertEscapeKey,
        ).toBeUndefined()
        expect(
            sanitizeSettings({ insertEscapeKey: "<A-x>" }).insertEscapeKey,
        ).toBeUndefined()
    })
})

describe("ringEnabled", () => {
    test("defaults to on and accepts booleans", () => {
        expect(DEFAULT_SETTINGS.ringEnabled).toBe(true)
        expect(sanitizeSettings({ ringEnabled: false }).ringEnabled).toBe(false)
        expect(sanitizeSettings({ ringEnabled: "yes" }).ringEnabled).toBeUndefined()
    })
})

describe("keycastEnabled", () => {
    test("is off by default and accepts booleans only", () => {
        expect(DEFAULT_SETTINGS.keycastEnabled).toBe(false)
        expect(
            sanitizeSettings({ keycastEnabled: true }).keycastEnabled,
        ).toBe(true)
        expect(
            sanitizeSettings({ keycastEnabled: "yes" }).keycastEnabled,
        ).toBeUndefined()
    })
})

describe("customCss", () => {
    test("defaults to off", () => {
        expect(DEFAULT_SETTINGS.customCss).toBe("")
    })

    test("keeps a stylesheet string, including markup characters", () => {
        const css = 'body { color: red } /* </style> stays text */'
        expect(sanitizeSettings({ customCss: css }).customCss).toBe(css)
    })

    test("ignores non-strings and oversize stylesheets", () => {
        expect(
            sanitizeSettings({ customCss: 42 }).customCss,
        ).toBeUndefined()
        expect(
            sanitizeSettings({
                customCss: "x".repeat(MAX_CUSTOM_CSS + 1),
            }).customCss,
        ).toBeUndefined()
        expect(
            sanitizeSettings({
                customCss: "x".repeat(MAX_CUSTOM_CSS),
            }).customCss,
        ).toHaveLength(MAX_CUSTOM_CSS)
    })
})

describe("validateKeymapCommand", () => {
    test.each([
        "vim.forward_word",
        "vim.motion line_end",
        "mode insert",
        "prompt_search forward",
        "composite vim.forward_char ; mode insert",
        "",
    ])("accepts %s", command => {
        expect(validateKeymapCommand(command)).toBeNull()
    })

    test.each(["mode input", "foo", "composite", "vim."])(
        "rejects %s",
        command => {
            expect(validateKeymapCommand(command)).not.toBeNull()
        },
    )
})
