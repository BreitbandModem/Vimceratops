/** Pure coverage accounting for the sandbox matrix.
 *
 * No browser and no `src/` import: the unit gate, the e2e suite and the
 * printed report all use these functions, so there is one definition of
 * "covered".
 */

import type {
    Capability,
    CapabilityStatus,
} from "./capabilities"
import type { MatrixCaseSpec } from "./cases"
import type { Sandbox, SurfaceRequirement } from "./registry"

export type CellStatus =
    | "covered"
    | "knownBug"
    | "notApplicable"
    | "unsupported"
    | "siteOnly"
    | "missing"

export interface CoverageCell {
    status: CellStatus
    /** Present for every non-covered cell. */
    reason?: string
    /** Case ids that justify the cell. */
    cases: string[]
}

export interface CoverageGap {
    capability: string
    sandbox: string
    reason: string
}

export interface CoverageBug {
    capability: string
    sandbox: string
    reason: string
    cases: string[]
}

export interface CoverageReport {
    cells: Record<string, Record<string, CoverageCell>>
    gaps: CoverageGap[]
    bugs: CoverageBug[]
}

/** The surface features a sandbox exposes. Mirrors the registry contract:
 * a sandbox can always override `supports`, and the default follows `kind`. */
export function surfaceFeatures(sandbox: Sandbox): SurfaceRequirement[] {
    if (sandbox.supports) return sandbox.supports
    switch (sandbox.kind) {
        case "plain":
            return [
                "multiline", "plainText", "brackets",
                "history", "selectionDirection",
            ]
        case "code":
            return [
                "multiline", "brackets", "history",
                "selectionDirection", "wrapping",
            ]
        case "rich":
        case "block":
            return [
                "multiline", "brackets", "history",
                "selectionDirection", "wrapping",
            ]
    }
}

export function missingRequirement(
    sandbox: Sandbox,
    requires: SurfaceRequirement[] = [],
): SurfaceRequirement | null {
    const features = surfaceFeatures(sandbox)
    return requires.find(requirement => !features.includes(requirement)) ?? null
}

export interface CaseApplicability {
    applies: boolean
    reason?: string
}

/** Whether a case can run on a sandbox: its surface requirements must be
 * present and the registry must not skip the case by id. Heavy cases are a
 * runtime budget gate, not a coverage exclusion: the report still counts
 * them, while the fast e2e run leaves them out. */
export function caseApplicability(
    sandbox: Sandbox,
    testCase: MatrixCaseSpec,
): CaseApplicability {
    const missing = missingRequirement(sandbox, testCase.requires)
    if (missing)
        return {
            applies: false,
            reason: `surface lacks ${missing}`,
        }
    if (sandbox.skip?.includes(testCase.id))
        return {
            applies: false,
            reason: `sandbox skips case ${testCase.id}`,
        }
    if (sandbox.cases && !sandbox.cases.includes(testCase.id))
        return {
            applies: false,
            reason: `outside this sandbox's focused matrix (${sandbox.cases.join(", ")})`,
        }
    return { applies: true }
}

function statusFor(capability: Capability): CellStatus | null {
    if (capability.status === "unsupported") return "unsupported"
    if (capability.status === "site-only") return "siteOnly"
    return null
}

/** Compute the cell for one capability on one sandbox. */
export function coverageCell(
    sandbox: Sandbox,
    capability: Capability,
    cases: MatrixCaseSpec[],
): CoverageCell {
    const declared = statusFor(capability)
    if (declared) {
        return {
            status: declared,
            reason: capability.note ?? capability.status,
            cases: [],
        }
    }
    const exclusion = sandbox.capabilities?.notApplicable?.[capability.id]
    if (exclusion)
        return { status: "notApplicable", reason: exclusion, cases: [] }
    const trackedBug = sandbox.capabilities?.knownBugs?.[capability.id]
    if (trackedBug)
        return { status: "knownBug", reason: trackedBug, cases: [] }
    const missing = missingRequirement(sandbox, capability.requires)
    if (missing)
        return {
            status: "notApplicable",
            reason: `surface lacks ${missing}`,
            cases: [],
        }
    if (sandbox.cases &&
        !cases.some(testCase =>
            testCase.covers.includes(capability.id) &&
            sandbox.cases!.includes(testCase.id)))
        return {
            status: "notApplicable",
            reason: `outside this sandbox's focused matrix (${sandbox.cases.join(", ")})`,
            cases: [],
        }
    const relevant = cases.filter(
        testCase =>
            testCase.covers.includes(capability.id) &&
            caseApplicability(sandbox, testCase).applies,
    )
    const knownFailures = new Set(sandbox.knownFailures ?? [])
    const passing = relevant.filter(testCase => !knownFailures.has(testCase.id))
    if (passing.length)
        return {
            status: "covered",
            cases: passing.map(testCase => testCase.id),
        }
    if (relevant.length) {
        const tracked = sandbox.capabilities?.knownBugs?.[capability.id]
        return {
            status: "knownBug",
            reason: tracked ?? `case(s) ${relevant
                .map(testCase => testCase.id)
                .join(", ")} are registered known failures`,
            cases: relevant.map(testCase => testCase.id),
        }
    }
    const skipped = cases.filter(testCase =>
        testCase.covers.includes(capability.id) &&
        sandbox.skip?.includes(testCase.id))
    return {
        status: "missing",
        reason: skipped.length
            ? `only covering case(s) skipped: ${skipped
                .map(testCase => testCase.id)
                .join(", ")}`
            : "no matrix case covers this capability",
        cases: [],
    }
}

export function buildCoverageReport(
    sandboxes: Sandbox[],
    cases: MatrixCaseSpec[],
    capabilities: Capability[],
): CoverageReport {
    const cells: CoverageReport["cells"] = {}
    const gaps: CoverageGap[] = []
    const bugs: CoverageBug[] = []
    for (const capability of capabilities) {
        cells[capability.id] = {}
        for (const sandbox of sandboxes) {
            const cell = coverageCell(sandbox, capability, cases)
            cells[capability.id][sandbox.id] = cell
            if (cell.status === "missing")
                gaps.push({
                    capability: capability.id,
                    sandbox: sandbox.id,
                    reason: cell.reason ?? "missing",
                })
            else if (cell.status === "knownBug")
                bugs.push({
                    capability: capability.id,
                    sandbox: sandbox.id,
                    reason: cell.reason ?? "known bug",
                    cases: cell.cases,
                })
        }
    }
    return { cells, gaps, bugs }
}

/** The symbol the printed report uses for a cell. */
export function cellLabel(cell: CoverageCell | undefined): string {
    switch (cell?.status) {
        case "covered": return "ok"
        case "knownBug": return "bug"
        case "notApplicable": return ".."
        case "unsupported": return "unsup"
        case "siteOnly": return "site"
        case "missing": return "GAP"
        default: return "?"
    }
}
