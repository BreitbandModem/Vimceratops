import {
    DEFAULT_SETTINGS,
    MAX_CUSTOM_CSS,
    applyStored,
    hintRuleFor,
    isEnabledFor,
    matchesSiteRule,
    normaliseEscapeKey,
    resetSettings,
    sanitizeSettings,
    settings,
    validateKeymapCommand,
} from "../src/settings"
import { normaliseKeyToken } from "../src/keys"

afterEach(() => resetSettings())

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

describe("hintRules", () => {
    test("the first matching rule wins", () => {
        const rules = [
            { pattern: "*.example.com", selector: ".generic" },
            { pattern: "docs.example.com", selector: ".docs" },
        ]
        expect(hintRuleFor("docs.example.com", { hintRules: rules })).toEqual(
            rules[0],
        )
        expect(hintRuleFor("other.com", { hintRules: rules })).toBeNull()
    })

    test("sanitises valid rules and drops no-op or invalid ones", () => {
        const clean = sanitizeSettings({
            hintRules: [
                {
                    pattern: " example.com ",
                    selector: " .toolbar ",
                    excludeSelector: ".ignored",
                    textFilter: " Edit ",
                    includeDefaultHintables: true,
                },
                { pattern: "empty.example", selector: "  " },
                { pattern: "", selector: ".x" },
                { pattern: "noop.example" },
                "not-an-object",
            ],
        })
        expect(clean.hintRules).toEqual([
            {
                pattern: "example.com",
                selector: ".toolbar",
                excludeSelector: ".ignored",
                textFilter: "Edit",
                includeDefaultHintables: true,
            },
        ])
    })

    test("ignores a non-array hintRules value", () => {
        expect(sanitizeSettings({ hintRules: {} }).hintRules).toBeUndefined()
    })

    test("resets to an empty list by default", () => {
        expect(DEFAULT_SETTINGS.hintRules).toEqual([])
        expect(settings.hintRules).toEqual([])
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
        "tridactyl.hint",
        "tridactyl.runbinding visual f",
        "",
    ])("accepts %s", command => {
        expect(validateKeymapCommand(command)).toBeNull()
    })

    test.each(["mode input", "foo", "composite", "vim.", "tridactyl.js"])(
        "rejects %s",
        command => {
            expect(validateKeymapCommand(command)).not.toBeNull()
        },
    )

    test.each([
        "tridactyl.runbinding visual",
        "tridactyl.runbinding visual a b",
        "tridactyl.runbinding ../visual f",
    ])("rejects malformed host dispatch %s", command => {
        expect(validateKeymapCommand(command)).not.toBeNull()
    })
})
