/// <reference types="jest" />
/**
 * Source-architecture guards. These are deliberately textual: they pin the
 * module boundaries that the runtime cannot express in the type system, and
 * they fail with the offending file list so the fix is obvious.
 *
 * The `DEBT` tables are the Phase 0 baseline of
 * docs/REARCHITECTURE_PLAN.md. They are a ratchet: a new file or a larger
 * count fails immediately, while fixing a file only requires deleting its
 * entry. The migration is complete when every table is empty; the metrics
 * script (`npm run metrics`) reports the live numbers.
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

/** Drop comments without touching string bodies, mirroring
 * `scripts/architecture-metrics.mjs`. Regex literals are rare enough here
 * that a miscount is acceptable. */
function stripComments(source: string): string {
    let out = ""
    let i = 0
    let mode = "code"
    while (i < source.length) {
        const c = source[i]
        const n = source[i + 1]
        if (mode === "code") {
            if (c === "/" && n === "/") {
                mode = "line"
                i += 2
                continue
            }
            if (c === "/" && n === "*") {
                mode = "block"
                i += 2
                continue
            }
            if (c === "'" || c === '"' || c === "`") {
                mode = c === "'" ? "single" : c === '"' ? "double" : "template"
            }
            out += c
            i++
            continue
        }
        if (mode === "line") {
            if (c === "\n") {
                mode = "code"
                out += c
            }
            i++
            continue
        }
        if (mode === "block") {
            if (c === "*" && n === "/") {
                mode = "code"
                i += 2
            } else {
                i++
            }
            continue
        }
        out += c
        if (c === "\\") {
            out += source[i + 1] ?? ""
            i += 2
            continue
        }
        if (
            (mode === "single" && c === "'") ||
            (mode === "double" && c === '"') ||
            (mode === "template" && c === "`")
        ) {
            mode = "code"
        }
        i++
    }
    return out
}

const files = walk(SRC).map(file => ({
    relative: path.relative(SRC, file).split(path.sep).join("/"),
    text: stripComments(fs.readFileSync(file, "utf8")),
}))

const ADAPTER_PREFIXES = ["vim/surface/", "vim/dom/", "editor/"]
const SITE_PREFIX = "vim/sites/"
const BOUNDARY = new Set([
    "vim/command.ts",
    "vim/dom.ts",
    "vim/editor_session.ts",
    "vim/native_lane.ts",
    "vim/native_selection.ts",
    "vim/reveal.ts",
    "vim/caret.ts",
])
const PURE_LIBRARY = new Set(["vim/text.ts"])

function isCommandModule(relative: string): boolean {
    if (!relative.startsWith("vim/")) return false
    if (ADAPTER_PREFIXES.some(prefix => relative.startsWith(prefix)))
        return false
    if (relative.startsWith(SITE_PREFIX)) return false
    if (BOUNDARY.has(relative) || PURE_LIBRARY.has(relative)) return false
    return true
}

function isAdapter(relative: string): boolean {
    return ADAPTER_PREFIXES.some(prefix => relative.startsWith(prefix)) ||
        relative.startsWith(SITE_PREFIX)
}

function hits(pattern: RegExp): string[] {
    return files
        .filter(source => pattern.test(source.text))
        .map(source => source.relative)
        .sort()
}

function perFile(
    pattern: RegExp,
    scope = files,
): Record<string, number> {
    const counts: Record<string, number> = {}
    for (const file of scope) {
        const found = Array.from(file.text.matchAll(pattern)).length
        if (found) counts[file.relative] = found
    }
    return counts
}

function withoutComments(pattern: RegExp): RegExp {
    return new RegExp(pattern.source, pattern.flags.replace("g", ""))
}

const commandModules = files.filter(file => isCommandModule(file.relative))
const outsideAdapters = files.filter(file => !isAdapter(file.relative))

const SUBSTRATE_SOURCE = [
    /\bisDomEditor\(/g,
    /\bisContentEditable\b/g,
    /\bkind\s*[!=]==?\s*"dom"/g,
    /\.keyOnly\b/g,
    /\bownerDocument\b/g,
    /\bgetSelection\(/g,
    /\bcreateRange\(/g,
    /\bexecCommand\(/g,
].map(pattern => pattern.source).join("|")
const SUBSTRATE_CHECKS = new RegExp(SUBSTRATE_SOURCE, "g")
const RESOLUTION = /\bsessionFor\(|\bkeyOnlyInput\(/g
const SUBSTRATE_IMPORT =
    /from\s+"[^"]*\/(?:dom|surface|sites|editor_session|native_lane|native_selection|caret|reveal)(?:\/|")/g
const SITE_IMPORT = /from\s+"[^"]*\/sites(?:\/|")/g
const EXEC_COMMAND = /\bexecCommand\(/g

/**
 * Baseline counts per file. Only shrink these: a new file, or a larger count
 * in a listed file, fails the matching test. Delete the entry when the file
 * no longer violates the rule.
 */
const DEBT: Record<string, Record<string, number>> = {
    "command substrate checks": {
        "vim/edit.ts": 16,
        "vim/find.ts": 14,
        "vim/history.ts": 11,
        "vim/indent.ts": 11,
        "vim/operator.ts": 11,
        "vim/put.ts": 35,
        "vim/search.ts": 10,
        "vim/soft_line.ts": 18,
        "vim/visual.ts": 9,
        "vim/visual/edits.ts": 64,
        "vim/visual/line.ts": 16,
        "vim/visual/objects.ts": 25,
        "vim/yank.ts": 1,
    },
    "command resolution": {
        "vim/edit.ts": 8,
        "vim/find.ts": 11,
        "vim/history.ts": 1,
        "vim/operator.ts": 5,
        "vim/put.ts": 8,
        "vim/search.ts": 8,
        "vim/soft_line.ts": 2,
        "vim/visual.ts": 6,
        "vim/visual/edits.ts": 13,
        "vim/visual/line.ts": 6,
        "vim/visual/objects.ts": 8,
        "vim/yank.ts": 3,
    },
    "command substrate imports": {
        "vim/commands.ts": 1,
        "vim/edit.ts": 7,
        "vim/find.ts": 7,
        "vim/history.ts": 4,
        "vim/indent.ts": 3,
        "vim/motion.ts": 3,
        "vim/operator.ts": 5,
        "vim/put.ts": 7,
        "vim/search.ts": 5,
        "vim/soft_line.ts": 5,
        "vim/visual.ts": 7,
        "vim/visual/edits.ts": 4,
        "vim/visual/line.ts": 4,
        "vim/visual/mirror.ts": 2,
        "vim/visual/objects.ts": 6,
        "vim/visual/selection.ts": 1,
        "vim/yank.ts": 3,
    },
    "execCommand outside adapters": {
        "vim/edit.ts": 4,
        "vim/find.ts": 2,
        "vim/history.ts": 1,
        "vim/put.ts": 9,
        "vim/soft_line.ts": 3,
        "vim/visual/edits.ts": 10,
    },
    "site imports outside adapters": {
        "vim/commands.ts": 1,
        "vim/edit.ts": 1,
        "vim/editor_session.ts": 2,
        "vim/find.ts": 1,
        "vim/history.ts": 1,
        "vim/put.ts": 1,
        "vim/soft_line.ts": 1,
        "vim/visual/line.ts": 1,
    },
}

function ratchet(rule: keyof typeof DEBT, counts: Record<string, number>): void {
    const known = DEBT[rule]
    const added = Object.keys(counts).filter(file => !(file in known))
    const grown = Object.entries(counts)
        .filter(([file, count]) => file in known && count > known[file])
        .map(([file, count]) => `${file}: ${known[file]} -> ${count}`)
    expect({ added, grown }).toEqual({ added: [], grown: [] })
}

describe("source architecture", () => {
    test("surfaceFor is confined to the resolver and the session", () => {
        expect(hits(/\bsurfaceFor\(/)).toEqual([
            "vim/editor_session.ts",
            "vim/surface/resolver.ts",
        ])
    })

    test("siteKeyOnly is confined to the policy registry and the adapters", () => {
        expect(hits(/\bsiteKeyOnly\(/)).toEqual([
            "editor/resolve.ts",
            "editor/rich.ts",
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

    // --- adapter-v2 ratchets (docs/REARCHITECTURE_PLAN.md, Phase 0) --------

    test("command modules do not gain new substrate checks", () => {
        ratchet("command substrate checks", perFile(SUBSTRATE_CHECKS, commandModules))
    })

    test("command modules do not gain new session/mirror resolution", () => {
        ratchet("command resolution", perFile(RESOLUTION, commandModules))
    })

    test("command modules do not gain new substrate imports", () => {
        ratchet("command substrate imports", perFile(SUBSTRATE_IMPORT, commandModules))
    })

    test("execCommand stays inside the adapters", () => {
        ratchet("execCommand outside adapters", perFile(EXEC_COMMAND, outsideAdapters))
    })

    test("site policies are imported only by adapters", () => {
        ratchet(
            "site imports outside adapters",
            perFile(SITE_IMPORT, outsideAdapters),
        )
    })

    test("the surface contract keeps no unread member", () => {
        // Metrics only: the plan's Phase 3 deletes these. This test keeps the
        // known-dead list visible instead of silently growing.
        const dead = [
            "freshness",
            "identity",
            "windowed",
            "selectionDirection",
            "wrapping",
            "nativeInput",
        ]
        const live = files.filter(file => {
            if (file.relative.startsWith("vim/surface/")) return false
            return dead.some(member =>
                withoutComments(new RegExp(`\\.capabilities\\.${member}\\b`))
                    .test(file.text))
        })
        expect(live).toEqual([])
    })
})
