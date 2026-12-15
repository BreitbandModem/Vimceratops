import { By } from "selenium-webdriver"
import { EditorSession } from "./editor_session"
import {
    BADGE_COLOUR_MODES,
    DEFAULT_SETTINGS,
    SETTINGS_SCHEMA,
    Settings,
} from "../src/settings"

jest.setTimeout(35000)

let session: EditorSession

beforeAll(async () => {
    session = await EditorSession.start()
})
afterAll(async () => {
    await session.stop()
})
beforeEach(async () => {
    await session.reset()
})

const schemaEntries = () =>
    Object.entries(SETTINGS_SCHEMA) as Array<
        [keyof Settings, typeof SETTINGS_SCHEMA[keyof Settings]]
    >

async function openOptions(): Promise<void> {
    await session.driver.get(session.optionsUrl())
    await session.driver.wait(
        async () =>
            (await session.driver.findElements(By.id("settings"))).length > 0,
        10000,
        "Timed out waiting for the options form",
    )
    // render() clears the dirty state and disables Save once settingsReady
    // has populated the form.
    await session.driver.wait(
        async () =>
            await session.execute<boolean>(
                'return document.getElementById("save").disabled',
            ),
        10000,
        "Timed out waiting for the options form to render",
    )
}

test("every schema setting has its declared control on the options page", async () => {
    await openOptions()
    for (const [key, descriptor] of schemaEntries()) {
        const { control } = descriptor
        if (control.kind === "colours") {
            for (const mode of BADGE_COLOUR_MODES) {
                const info = await session.execute<{
                    tag: string
                    type: string
                } | null>(`
                    const element = document.getElementById(
                        ${JSON.stringify(control.idPrefix + mode)},
                    )
                    return element
                        ? { tag: element.tagName, type: element.type }
                        : null
                `)
                expect({ key, mode, info }).toEqual({
                    key,
                    mode,
                    info: { tag: "INPUT", type: "color" },
                })
            }
            continue
        }
        const info = await session.execute<{
            tag: string
            type: string
        } | null>(`
            const element = document.getElementById(
                ${JSON.stringify(control.id)},
            )
            return element
                ? { tag: element.tagName, type: element.type || "" }
                : null
        `)
        const expectedTag = {
            checkbox: "INPUT",
            select: "SELECT",
            text: "INPUT",
            textarea: "TEXTAREA",
            list: "UL",
        }[control.kind]
        expect({ key, tag: info?.tag }).toEqual({ key, tag: expectedTag })
        if (control.kind === "checkbox")
            expect({ key, type: info?.type }).toEqual({ key, type: "checkbox" })
    }
})

test("the options page renders every stored setting", async () => {
    const stored: Settings = {
        ...DEFAULT_SETTINGS,
        enabled: false,
        defaultEnabled: false,
        includeSensitiveFields: true,
        blockUnmapped: false,
        openLineNewline: "paragraph",
        escapeReleases: false,
        insertEscapeKey: "<C-c>",
        badgeEnabled: false,
        badgePosition: "top-left",
        badgeShowSuffix: false,
        ringEnabled: false,
        keycastEnabled: true,
        customCss: "body { color: red; }",
        debug: true,
        sites: [{
            pattern: "example.com",
            enabled: false,
            openLineNewline: "paragraph",
        }],
        badgeColours: {
            insert: "#112233",
            normal: "#445566",
            visual: "#778899",
            visualline: "#aabbcc",
            operator: "#ddeeff",
            char: "#010203",
        },
        keymaps: { normal: { H: "vim.backward_word", "%": "" } },
    }
    await session.settings(stored)
    await openOptions()

    const simple = schemaEntries().flatMap(([key, descriptor]) => {
        const { control } = descriptor
        if (
            control.kind === "checkbox" || control.kind === "select" ||
            control.kind === "text" || control.kind === "textarea"
        ) {
            return [{ key, kind: control.kind, id: control.id }]
        }
        return []
    })
    const rendered = await session.execute<any>(`
        const simple = ${JSON.stringify(simple)}
        const result = { controls: {}, colours: {}, sites: [] }
        for (const entry of simple) {
            const element = document.getElementById(entry.id)
            result.controls[entry.key] = entry.kind === "checkbox"
                ? element.checked
                : element.value
        }
        for (const mode of ${JSON.stringify(BADGE_COLOUR_MODES)})
            result.colours[mode] = document.getElementById("colour-" + mode).value
        result.sites = [...document.querySelectorAll("#site-list li")].map(li => {
            const rule = {
                pattern: li.querySelector("code")?.textContent ?? "",
                enabled: li.querySelector("button")?.textContent === "Enabled",
            }
            const newline = li.querySelector("select")?.value ?? ""
            if (newline) rule.openLineNewline = newline
            return rule
        })
        return result
    `)

    for (const [key, descriptor] of schemaEntries()) {
        const { control } = descriptor
        if (control.kind === "colours") {
            for (const mode of BADGE_COLOUR_MODES)
                expect(rendered.colours[mode]).toBe(stored.badgeColours[mode])
        } else if (control.kind === "list") {
            expect(rendered.sites).toEqual(stored.sites)
        } else if (key === "keymaps") {
            expect(JSON.parse(rendered.controls.keymaps)).toEqual(stored.keymaps)
        } else {
            expect(rendered.controls[key]).toEqual(stored[key])
        }
    }
})

test("editing every schema control saves the matching settings", async () => {
    const edited: Settings = {
        ...DEFAULT_SETTINGS,
        enabled: false,
        defaultEnabled: false,
        includeSensitiveFields: true,
        blockUnmapped: false,
        openLineNewline: "paragraph",
        escapeReleases: false,
        insertEscapeKey: "<C-c>",
        badgeEnabled: false,
        badgePosition: "bottom-left",
        badgeShowSuffix: false,
        ringEnabled: false,
        keycastEnabled: true,
        customCss: ".vimceratops-badge { opacity: .9; }",
        debug: true,
        sites: [{
            pattern: "example.org",
            enabled: false,
            openLineNewline: "soft",
        }],
        badgeColours: {
            insert: "#123456",
            normal: "#654321",
            visual: "#111111",
            visualline: "#222222",
            operator: "#333333",
            char: "#444444",
        },
        keymaps: { normal: { Q: "vim.forward_word", "%": "" } },
    }
    await openOptions()

    const mutations: string[] = []
    for (const [key, descriptor] of schemaEntries()) {
        const { control } = descriptor
        if (control.kind === "checkbox") {
            mutations.push(
                `document.getElementById(${JSON.stringify(control.id)}).checked = ${JSON.stringify(edited[key])}`,
            )
        } else if (control.kind === "select") {
            mutations.push(
                `(() => { const el = document.getElementById(${JSON.stringify(control.id)}); el.value = ${JSON.stringify(edited[key])}; el.dispatchEvent(new Event("change", { bubbles: true })) })()`,
            )
        } else if (control.kind === "text") {
            mutations.push(
                `(() => { const el = document.getElementById(${JSON.stringify(control.id)}); el.value = ${JSON.stringify(edited[key])}; el.dispatchEvent(new Event("input", { bubbles: true })) })()`,
            )
        } else if (control.kind === "textarea") {
            const value = key === "keymaps"
                ? JSON.stringify(edited.keymaps, null, 2)
                : String(edited[key])
            mutations.push(
                `(() => { const el = document.getElementById(${JSON.stringify(control.id)}); el.value = ${JSON.stringify(value)}; el.dispatchEvent(new Event("input", { bubbles: true })) })()`,
            )
        } else if (control.kind === "colours") {
            for (const mode of BADGE_COLOUR_MODES) {
                mutations.push(
                    `(() => { const el = document.getElementById(${JSON.stringify(control.idPrefix + mode)}); el.value = ${JSON.stringify(edited.badgeColours[mode])}; el.dispatchEvent(new Event("input", { bubbles: true })) })()`,
                )
            }
        } else if (control.kind === "list") {
            const rule = edited.sites[0]
            mutations.push(`
                document.getElementById("site-pattern").value = ${JSON.stringify(rule.pattern)};
                document.getElementById("site-enabled").value = ${JSON.stringify(String(rule.enabled))};
                document.getElementById("site-newline").value = ${JSON.stringify(rule.openLineNewline ?? "")};
                document.getElementById("site-add").click();
            `)
        }
    }
    await session.execute(`${mutations.join(";\n")};\nreturn true`)

    expect(
        await session.execute<boolean>(
            'return document.getElementById("status").textContent === "Unsaved changes"',
        ),
    ).toBe(true)

    await session.execute(
        'document.getElementById("settings").requestSubmit(); return true',
    )
    await session.waitFor(
        "the options page to save",
        async () =>
            (await session.execute<string>(
                'return document.getElementById("status").textContent',
            )) === "Saved.",
    )

    const saved = await session.execute<Settings>(
        'return browser.storage.local.get("settings").then(result => result.settings)',
    )
    for (const [key, descriptor] of schemaEntries()) {
        const { control } = descriptor
        if (control.kind === "colours") {
            expect(saved.badgeColours).toEqual(edited.badgeColours)
        } else {
            expect(saved[key]).toEqual(edited[key])
        }
    }
})
