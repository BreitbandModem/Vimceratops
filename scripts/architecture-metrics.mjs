#!/usr/bin/env node
/**
 * Architecture metrics for the adapter-v2 migration.
 *
 * This is a trend report, not a gate. It counts the coupling that the
 * rearchitecture plan (docs/REARCHITECTURE_PLAN.md) removes, so every PR can
 * report a delta. `tests/architecture.test.ts` owns the hard ratchet.
 *
 * Usage: node scripts/architecture-metrics.mjs [--json]
 */
import { readdirSync, readFileSync, statSync } from "node:fs"
import { dirname, join, relative, resolve, sep } from "node:path"
import { fileURLToPath } from "node:url"

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..")
const SRC = join(ROOT, "src")

function walk(directory) {
    const entries = readdirSync(directory, { withFileTypes: true })
    return entries.flatMap(entry => {
        const full = join(directory, entry.name)
        if (entry.isDirectory()) return walk(full)
        return entry.name.endsWith(".ts") ? [full] : []
    })
}

/** Drop comments without touching string bodies. Regex literals are rare
 * enough here that a miscount is acceptable; the scanner only needs to make
 * the counts meaningful, not exact TypeScript trivia. */
function stripComments(source) {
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
        // Inside a string or template literal.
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

const files = walk(SRC).map(file => {
    const relativePath = relative(SRC, file).split(sep).join("/")
    const raw = readFileSync(file, "utf8")
    return { relative: relativePath, text: stripComments(raw), raw }
})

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

function isCommandModule(relative) {
    if (!relative.startsWith("vim/")) return false
    if (ADAPTER_PREFIXES.some(prefix => relative.startsWith(prefix)))
        return false
    if (relative.startsWith(SITE_PREFIX)) return false
    if (BOUNDARY.has(relative) || PURE_LIBRARY.has(relative)) return false
    return true
}

function isAdapter(relative) {
    return ADAPTER_PREFIXES.some(prefix => relative.startsWith(prefix)) ||
        relative.startsWith(SITE_PREFIX)
}

function count(pattern, scope = files) {
    const matches = scope.flatMap(file =>
        Array.from(file.text.matchAll(pattern)).map(() => file))
    return {
        total: matches.length,
        files: [...new Set(matches.map(file => file.relative))].sort(),
    }
}

function perFile(pattern, scope = files) {
    const counts = {}
    for (const file of scope) {
        const hits = Array.from(file.text.matchAll(pattern)).length
        if (hits) counts[file.relative] = hits
    }
    return counts
}

function keysAfter(relative, marker, keyPattern, endMarker) {
    const file = files.find(candidate => candidate.relative === relative)
    if (!file) return { total: 0, files: [] }
    const start = file.text.indexOf(marker)
    if (start < 0) return { total: 0, files: [] }
    const end = endMarker ? file.text.indexOf(endMarker, start + marker.length) : -1
    const body = file.text.slice(start, end < 0 ? undefined : end)
    const keys = new Set(
        Array.from(body.matchAll(keyPattern)).map(match => match[1]),
    )
    return { total: keys.size, files: [...keys].sort() }
}

const commandModules = files.filter(file => isCommandModule(file.relative))
const adapterFiles = files.filter(file => isAdapter(file.relative))
const outsideAdapters = files.filter(file => !isAdapter(file.relative))

const SUBSTRATE_PATTERNS = [
    /\bisDomEditor\(/g,
    /\bisContentEditable\b/g,
    /\bkind\s*[!=]==?\s*"dom"/g,
    /\.keyOnly\b/g,
    /\bownerDocument\b/g,
    /\bgetSelection\(/g,
    /\bcreateRange\(/g,
    /\bexecCommand\(/g,
]

function substrateChecks(scope) {
    const perFile = []
    for (const file of scope) {
        let hits = 0
        for (const pattern of SUBSTRATE_PATTERNS) {
            hits += Array.from(file.text.matchAll(pattern)).length
        }
        if (hits) perFile.push({ file: file.relative, hits })
    }
    return perFile.sort((a, b) => b.hits - a.hits || a.file.localeCompare(b.file))
}

const commandSubstrate = substrateChecks(commandModules)
const outsideCommand = substrateChecks(
    files.filter(file => !isCommandModule(file.relative) && !isAdapter(file.relative)),
)

const commandSubstratePerFile = perFile(
    new RegExp(SUBSTRATE_PATTERNS.map(pattern => pattern.source).join("|"), "g"),
    commandModules,
)
const commandResolutionPerFile = perFile(
    /\bsessionFor\(|\bkeyOnlyInput\(/g,
    commandModules,
)
const substrateImportPattern =
    /from\s+"[^"]*\/(?:dom|surface|sites|editor_session|native_lane|native_selection|caret|reveal)(?:\/|")/g
const commandSubstrateImportsPerFile = perFile(
    substrateImportPattern,
    commandModules,
)
const siteImportPattern = /from\s+"[^"]*\/sites(?:\/|")/g

const execOutsideAdapters = count(/\bexecCommand\(/g, outsideAdapters)
const execOutsideAdaptersPerFile = perFile(/\bexecCommand\(/g, outsideAdapters)
const sessionFor = count(/\bsessionFor\(/g)
const surfaceFor = count(/\bsurfaceFor\(/g)
const keyOnlyInput = count(/\bkeyOnlyInput\(/g)
const siteKeyOnly = count(/\bsiteKeyOnly\(/g)
const capabilitiesReads = count(/\.capabilities\./g, outsideAdapters)
const siteImportsOutsideAdaptersPerFile = perFile(
    siteImportPattern,
    outsideAdapters,
)

const fallbacks = keysAfter(
    "vim/commands.ts",
    "export const nativeFallbacks",
    /^\s{4}([a-z_]+):\s/gm,
)
const registry = keysAfter(
    "vim/commands.ts",
    "export const vimCommands",
    /^\s{4}([a-z_]+):\s/gm,
    "export const nativeFallbacks",
)
const visualLineCommands = registry.files.filter(key =>
    key.startsWith("visual_line_"))

const LINE_HELPERS =
    /\bfunction\s+(lineBounds|lineStarts|textLineSpans|lineSpans|blockAt|blockLines|editorLines|lineDeleteRange|lineChangeRange)\b/g
const lineHelpers = count(LINE_HELPERS)

const CONTRACT_MEMBERS = [
    { member: "capabilities.freshness", pattern: /\.capabilities\.freshness\b/ },
    { member: "capabilities.identity", pattern: /\.capabilities\.identity\b/ },
    { member: "capabilities.windowed", pattern: /\.capabilities\.windowed\b/ },
    { member: "capabilities.selectionDirection", pattern: /\.capabilities\.selectionDirection\b/ },
    { member: "capabilities.wrapping", pattern: /\.capabilities\.wrapping\b/ },
    { member: "capabilities.nativeInput", pattern: /\.capabilities\.nativeInput\b/ },
    { member: "snapshot.units()", pattern: /\.units\(/g },
    { member: "surface.transaction()", pattern: /\.transaction\(/g },
    { member: "surface.apply(plan, expect)", pattern: /\.apply\([^;\n]*\bexpect\b/g },
    { member: "surface.setCaretInBlock()", pattern: /\.setCaretInBlock\b/g },
]
const contractConsumers = CONTRACT_MEMBERS.map(({ member, pattern }) => ({
    member,
    consumers: files.filter(file => {
        if (file.relative.startsWith("vim/surface/")) return false
        return new RegExp(pattern.source, pattern.flags.replace("g", "")).test(
            file.text,
        )
    }).length,
}))

const report = {
    commandModules: commandModules.length,
    adapterModules: adapterFiles.length,
    commandSubstrate: {
        total: commandSubstrate.reduce((sum, entry) => sum + entry.hits, 0),
        files: commandSubstrate,
    },
    outsideCommandSubstrate: {
        total: outsideCommand.reduce((sum, entry) => sum + entry.hits, 0),
        files: outsideCommand,
    },
    debt: {
        "command-substrate": commandSubstratePerFile,
        "command-resolution": commandResolutionPerFile,
        "command-substrate-imports": commandSubstrateImportsPerFile,
        "exec-outside-adapters": execOutsideAdaptersPerFile,
        "site-imports-outside-adapters": siteImportsOutsideAdaptersPerFile,
    },
    execOutsideAdapters,
    sessionFor,
    surfaceFor,
    keyOnlyInput,
    siteKeyOnly,
    capabilitiesReads,
    nativeFallbackEntries: fallbacks.total,
    registeredCommands: registry.total,
    visualLineCommands,
    lineHelperFiles: lineHelpers.files,
    contractConsumers,
}

if (process.argv.includes("--json")) {
    console.log(JSON.stringify(report, null, 2))
    process.exit(0)
}

function line(label, value, detail) {
    const suffix = detail ? `  ${detail}` : ""
    console.log(`${label.padEnd(38)}${String(value).padStart(5)}${suffix}`)
}

console.log("vimceratops architecture metrics")
console.log("=".repeat(60))
line("Command modules", report.commandModules)
line("Substrate modules (allowed)", report.adapterModules)
line("Substrate checks in commands", report.commandSubstrate.total,
    `${report.commandSubstrate.files.length} files`)
for (const entry of report.commandSubstrate.files)
    console.log(`  ${entry.file.padEnd(34)}${String(entry.hits).padStart(5)}`)
line("Substrate checks elsewhere", report.outsideCommandSubstrate.total,
    `${report.outsideCommandSubstrate.files.length} files`)
line("execCommand outside adapters", report.execOutsideAdapters.total,
    report.execOutsideAdapters.files.join(", "))
line("sessionFor call sites", report.sessionFor.total)
line("surfaceFor call sites", report.surfaceFor.total)
line("keyOnlyInput call sites", report.keyOnlyInput.total)
line("siteKeyOnly call sites", report.siteKeyOnly.total)
line("capabilities reads (non-adapter)", report.capabilitiesReads.total)
line("Native fallback entries", report.nativeFallbackEntries)
line("Registered commands", report.registeredCommands)
line("visual_line_* commands", report.visualLineCommands.length)
line("Line-model helper files", report.lineHelperFiles.length,
    report.lineHelperFiles.join(", "))
console.log("Contract members with no consumer outside the surface:")
for (const entry of report.contractConsumers)
    console.log(`  ${entry.member.padEnd(34)}${String(entry.consumers).padStart(5)}`)
