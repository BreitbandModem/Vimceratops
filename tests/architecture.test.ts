/// <reference types="jest" />
/**
 * Source-architecture guards. These are deliberately textual: they pin the
 * module boundaries that the runtime cannot express in the type system, and
 * they fail with the offending file list so the fix is obvious.
 */
import * as fs from "fs"
import * as path from "path"

const SRC = path.resolve(__dirname, "../src")

function walk(directory: string): string[] {
    const entries = fs.readdirSync(directory, { withFileTypes: true })
    return entries.flatMap(entry => {
        const full = path.join(directory, entry.name)
        return entry.isDirectory() ? walk(full) : full.endsWith(".ts") ? [full] : []
    })
}

const files = walk(SRC)
const sources = files.map(file => ({
    relative: path.relative(SRC, file).split(path.sep).join("/"),
    text: fs.readFileSync(file, "utf8"),
}))

function hits(pattern: RegExp): string[] {
    return sources
        .filter(source => pattern.test(source.text))
        .map(source => source.relative)
        .sort()
}

describe("source architecture", () => {
    test("surfaceFor is confined to the resolver and the session", () => {
        expect(hits(/\bsurfaceFor\(/)).toEqual([
            "vim/editor_session.ts",
            "vim/surface/resolver.ts",
        ])
    })

    test("siteKeyOnly is confined to the policy registry and the flat driver", () => {
        expect(hits(/\bsiteKeyOnly\(/)).toEqual([
            "vim/sites/policies.ts",
            "vim/surface/drivers/flat.ts",
        ])
    })

    test("source modules import the narrow dom modules, not the barrel", () => {
        const barrels = [/from\s+"\.\/dom"/, /from\s+"\.\.\/dom"/, /from\s+"\.\.\/\.\.\/dom"/]
        expect(barrels.flatMap(pattern => hits(pattern))).toEqual([])
    })

    test("source modules import the narrow site modules, not the barrel", () => {
        const barrels = [/from\s+"\.\/sites"/, /from\s+"\.\.\/sites"/, /from\s+"\.\.\/\.\.\/sites"/]
        expect(barrels.flatMap(pattern => hits(pattern))).toEqual([])
    })

    test("isContentEditable is confined to the DOM implementation and its boundary helper", () => {
        expect(hits(/\bisContentEditable\b/)).toEqual([
            "vim/dom/keys.ts",
            "vim/dom/model.ts",
            "vim/native_selection.ts",
            "vim/surface/drivers/dom.ts",
        ])
    })
})
