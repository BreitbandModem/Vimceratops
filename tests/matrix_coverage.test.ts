/** The capability-coverage gate: a normal unit test so CI fails on an
 * unexplained matrix gap without launching a browser.
 *
 * The e2e suite drives the run bodies; this test owns the contract between
 * the declared command surface, the production keymaps, the sandbox registry
 * and the case metadata.
 */

import { vimCommands } from "../src/vim/commands"
import { normalMaps } from "../src/keymaps"
import {
    editorOperatorMaps,
    editorVisualLineMaps,
    editorVisualMaps,
} from "../src/vim/modes"
import {
    CAPABILITIES,
    CAPABILITY_BY_ID,
    INTERNAL_COMMANDS,
    TEST_ONLY_BINDINGS,
    TEST_ONLY_BINDING_REASONS,
} from "../e2e/sandboxes/capabilities"
import { CASE_SPECS } from "../e2e/sandboxes/cases"
import {
    buildCoverageReport,
    caseApplicability,
} from "../e2e/sandboxes/coverage"
import { SANDBOXES } from "../e2e/sandboxes/registry"

const capabilityIds = new Set(CAPABILITIES.map(capability => capability.id))
const caseIds = new Set(CASE_SPECS.map(testCase => testCase.id))
const commandSurface = new Set([
    ...Object.keys(vimCommands),
    ...INTERNAL_COMMANDS,
])

test("every Vim command is declared by a capability or as internal", () => {
    const declared = new Set([
        ...CAPABILITIES.flatMap(capability => capability.commands ?? []),
        ...INTERNAL_COMMANDS,
    ])
    const missing = [...commandSurface].filter(
        command => !declared.has(command),
    )
    expect(missing).toEqual([])
})

test("every capability command exists in the command surface", () => {
    const unknown: string[] = []
    for (const capability of CAPABILITIES)
        for (const command of capability.commands ?? [])
            if (!commandSurface.has(command))
                unknown.push(`${capability.id} -> ${command}`)
    expect(unknown).toEqual([])
})

test("every capability id used by a case exists", () => {
    const unknown: string[] = []
    for (const testCase of CASE_SPECS)
        for (const cover of testCase.covers)
            if (!capabilityIds.has(cover))
                unknown.push(`${testCase.id} -> ${cover}`)
    expect(unknown).toEqual([])
})

test("case ids are unique", () => {
    expect(caseIds.size).toBe(CASE_SPECS.length)
})

test("site-only and unsupported capabilities carry a reason", () => {
    const missing = CAPABILITIES
        .filter(capability =>
            capability.status !== "supported" && !capability.note?.trim())
        .map(capability => capability.id)
    expect(missing).toEqual([])
})

test("sandbox exclusions name a real capability", () => {
    const unknown: string[] = []
    for (const sandbox of SANDBOXES) {
        for (const id of Object.keys(
            sandbox.capabilities?.notApplicable ?? {},
        ))
            if (!capabilityIds.has(id))
                unknown.push(`${sandbox.id} notApplicable -> ${id}`)
        for (const id of Object.keys(sandbox.capabilities?.knownBugs ?? {}))
            if (!capabilityIds.has(id))
                unknown.push(`${sandbox.id} knownBugs -> ${id}`)
        for (const id of sandbox.skip ?? [])
            if (!caseIds.has(id))
                unknown.push(`${sandbox.id} skip -> ${id}`)
        for (const id of sandbox.knownFailures ?? [])
            if (!caseIds.has(id))
                unknown.push(`${sandbox.id} knownFailures -> ${id}`)
        const empty = Object.entries(
            sandbox.capabilities?.notApplicable ?? {},
        ).filter(([, reason]) => !reason.trim())
        for (const [id] of empty)
            unknown.push(`${sandbox.id} notApplicable ${id} has no reason`)
        const emptyBugs = Object.entries(
            sandbox.capabilities?.knownBugs ?? {},
        ).filter(([, reason]) => !reason.trim())
        for (const [id] of emptyBugs)
            unknown.push(`${sandbox.id} knownBugs ${id} has no reason`)
    }
    expect(unknown).toEqual([])
})

test("one-line sandboxes skip multiline cases by surface, not by case id", () => {
    const single = SANDBOXES.filter(sandbox =>
        sandbox.supports?.includes("singleLine"))
    expect(single.length).toBeGreaterThan(0)
    for (const sandbox of single) {
        const multiline = CASE_SPECS.filter(testCase =>
            testCase.requires?.includes("multiline"))
        expect(multiline.length).toBeGreaterThan(0)
        for (const testCase of multiline)
            expect(caseApplicability(sandbox, testCase).applies).toBe(false)
    }
})

test("supported capabilities are covered or explicitly excluded", () => {
    const report = buildCoverageReport(SANDBOXES, CASE_SPECS, CAPABILITIES)
    expect(report.gaps).toEqual([])
})

test("no tracked capability bugs remain", () => {
    const report = buildCoverageReport(SANDBOXES, CASE_SPECS, CAPABILITIES)
    expect(report.bugs).toEqual([])
})

test("registered known failures are tracked bugs, not coverage", () => {
    const report = buildCoverageReport(SANDBOXES, CASE_SPECS, CAPABILITIES)
    for (const bug of report.bugs)
        expect(bug.reason.length).toBeGreaterThan(0)
})

/** A key is production-bound when the map has it, when a leading count
 * strips to it, or when a multi-key sequence starts with a bound key (the
 * prefix parser arms the rest). */
function bound(
    map: Record<string, string>,
    key: string,
): boolean {
    if (map[key] !== undefined) return true
    const counted = key.replace(/^[1-9][0-9]*/, "")
    if (counted !== key && counted) return bound(map, counted)
    if (key.length > 1 && !key.startsWith("<") && map[key[0]] !== undefined)
        return true
    return false
}

test("every capability key is bound by the production maps", () => {
    const maps = {
        normal: normalMaps,
        visual: editorVisualMaps,
        visualline: editorVisualLineMaps,
        operator: editorOperatorMaps,
    }
    const unbound: string[] = []
    const modes = ["normal", "visual", "visualline", "operator"] as const
    for (const capability of CAPABILITIES) {
        for (const mode of modes) {
            for (const key of capability.keys?.[mode] ?? [])
                if (!bound(maps[mode], key))
                    unbound.push(`${capability.id} ${mode} ${key}`)
        }
    }
    expect(unbound).toEqual([])
})

test("test-only bindings are declared and explained", () => {
    expect(Object.keys(TEST_ONLY_BINDINGS).sort()).toEqual(
        Object.keys(TEST_ONLY_BINDING_REASONS).sort(),
    )
    for (const reason of Object.values(TEST_ONLY_BINDING_REASONS))
        expect(reason.trim().length).toBeGreaterThan(10)
})

test("known failure ids stay inside the matrix", () => {
    for (const sandbox of SANDBOXES)
        for (const id of sandbox.knownFailures ?? [])
            expect(caseIds.has(id)).toBe(true)
})

test("capability manifest ids are unique", () => {
    expect(capabilityIds.size).toBe(CAPABILITIES.length)
    expect(CAPABILITY_BY_ID.size).toBe(CAPABILITIES.length)
})
