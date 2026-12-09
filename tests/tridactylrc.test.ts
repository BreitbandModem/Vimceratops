/** The contributed rc must target Vimceratops's per-client Tridactyl maps. */

import { readFileSync } from "fs"
import { join } from "path"

const root = join(__dirname, "..")
const manifest = JSON.parse(
    readFileSync(join(root, "extension/manifest.json"), "utf8"),
)
const clientId = manifest.browser_specific_settings.gecko.id as string
const rc = readFileSync(join(root, "contrib/tridactylrc"), "utf8")

function externalModes(text: string): string[] {
    return Array.from(text.matchAll(/--mode=(external\S+)/g), match => match[1])
}

test("every external bind uses the manifest client ID", () => {
    const modes = externalModes(rc)
    expect(modes.length).toBeGreaterThan(0)

    for (const mode of modes) {
        const at = mode.indexOf("@")
        expect(at).toBeGreaterThan("external".length)
        expect(mode.slice(at + 1)).toBe(clientId)

        const context = mode.slice("external".length, at)
        expect(["host", "normal", "visual", "visualline"]).toContain(context)
    }
})

test("the rc still binds the host release and visual hints", () => {
    const contexts = new Set(
        externalModes(rc).map(mode =>
            mode.slice("external".length, mode.indexOf("@")),
        ),
    )
    expect(contexts).toEqual(new Set(["host", "visual", "visualline"]))
})
