/** On-demand live-site matrix probe. Run through `npm run test:live -- --site
 * notion`, never as part of CI: it opens a headed Firefox, waits for a manual
 * login/navigation, then runs the shared command matrix against the open
 * editor and writes a deviation report. */
import { mkdirSync, writeFileSync } from "fs"
import { join, relative } from "path"
import {
    CASE_BY_ID,
    CASE_SPECS,
    GROUP_ORDER,
    type MatrixCaseSpec,
} from "../sandboxes/cases"
import { caseApplicability } from "../sandboxes/coverage"
import {
    CANONICAL,
    MATRIX_RUNS,
    configureMatrix,
    resetDocument,
    setKnownCase,
    type MatrixEditor,
} from "../matrix"
import { captureLiveDebug } from "./debug"
import { liveSandbox } from "./profile"
import { liveSite } from "./sites"
import { LiveBrowser } from "./session"
import { sessionFile } from "./session_state"
import { LiveTarget } from "./target"

jest.setTimeout(180000)

const siteId = process.env.VIMCERATOPS_LIVE_SITE || "notion"
const profile = liveSite(siteId)
const liveCaseIds = new Set((profile.cases ?? []).map(testCase => testCase.id))
for (const id of Object.keys(profile.knownDeviations ?? {})) {
    if (!CASE_BY_ID.has(id) && !liveCaseIds.has(id)) {
        throw new Error(
            `Live site ${profile.id} lists unknown known deviation ${id}`,
        )
    }
}
const descriptor = liveSandbox(profile)
const heavy = process.env.VIMCERATOPS_LIVE_HEAVY === "1"

const requestedCases = (process.env.VIMCERATOPS_LIVE_CASES ?? "")
    .split(",")
    .map(value => value.trim())
    .filter(Boolean)

interface MatrixCase extends MatrixCaseSpec {
    run: (editor: MatrixEditor) => Promise<void>
}

const missingRuns = CASE_SPECS.filter(
    spec => !MATRIX_RUNS.some(run => run.id === spec.id))
if (missingRuns.length) {
    throw new Error(
        `Matrix cases have no run body: ${missingRuns
            .map(spec => spec.id).join(", ")}`,
    )
}
const ALL_CASES: MatrixCase[] = MATRIX_RUNS.map(run => {
    const spec = CASE_BY_ID.get(run.id)
    if (!spec) throw new Error(`Matrix run ${run.id} has no case metadata`)
    return { ...spec, run: run.run }
})
const requested = (testCase: MatrixCase): boolean =>
    !requestedCases.length || requestedCases.includes(testCase.id)
const SHARED_CASES = ALL_CASES.filter(testCase =>
    (heavy || !testCase.heavy) &&
    caseApplicability(descriptor, testCase).applies &&
    requested(testCase),
)
const LIVE_CASES: MatrixCase[] = (profile.cases ?? [])
    .filter(testCase => (heavy || !testCase.heavy) && requested({
        ...testCase,
        covers: [],
    }))
    .map(testCase => ({ ...testCase, covers: [] }))
const CASES = [...SHARED_CASES, ...LIVE_CASES]

interface CaseRecord {
    id: string
    group: string
    status: "ok" | "deviation" | "known-deviation"
    durationMs: number
    error?: string
    knownReason?: string
    docText?: string
    debug?: {
        json: string
        html?: string
        screenshot?: string
    }
}

const records: CaseRecord[] = []
const startedAt = new Date().toISOString()
const stamp = startedAt.replace(/[:.]/g, "-")
const debugDir = join(
    process.cwd(),
    "artifacts-live",
    "debug",
    `${profile.id}-${stamp}`,
)
let browser: LiveBrowser | undefined
let target: LiveTarget | undefined
let siteUrl = ""

beforeAll(async () => {
    browser = await LiveBrowser.start(profile)
    siteUrl = await browser.currentSiteUrl()
    target = new LiveTarget(browser, profile)
    await target.attach()
    configureMatrix(target, profile.fixture)
    if (profile.public) {
        process.stdout.write(
            `Running public ${profile.name} probe at ${siteUrl}\n`,
        )
    } else {
        await browser.saveSession()
        process.stdout.write(
            `Saved ${profile.name} login session (cookies + localStorage) to ${
                sessionFile(profile.id)
            } (use --fresh to force a new login)\n`,
        )
    }
}, 30 * 60 * 1000)

afterAll(async () => {
    if (!profile.public)
        await browser?.saveSession().catch(() => undefined)
    const finishedAt = new Date().toISOString()
    const deviations = records.filter(record =>
        record.status === "deviation" || record.status === "known-deviation")
    const ok = records.filter(record => record.status === "ok").length
    const unknown = records.filter(record => record.status === "deviation")
        .length
    const known = records.filter(record =>
        record.status === "known-deviation").length

    const report = {
        site: profile.id,
        siteName: profile.name,
        url: siteUrl,
        startedAt,
        finishedAt,
        fixture: profile.fixture ?? CANONICAL,
        total: records.length,
        ok,
        deviations: deviations.length,
        unknownDeviations: unknown,
        knownDeviations: known,
        cases: records,
    }
    const outDir = join(process.cwd(), "artifacts-live")
    mkdirSync(outDir, { recursive: true })
    const base = join(outDir, `${profile.id}-${stamp}`)
    writeFileSync(`${base}.json`, JSON.stringify(report, null, 2))

    const lines = [
        `# Vimceratops live probe: ${profile.name}`,
        "",
        `- URL: ${siteUrl || "(unknown)"}`,
        `- Started: ${startedAt}`,
        `- Finished: ${finishedAt}`,
        `- Result: ${ok} ok, ${unknown} new deviation(s), ${known} known deviation(s)`,
        "",
        "| Group | Case | Status | Detail | Debug |",
        "| --- | --- | --- | --- | --- |",
    ]
    for (const record of records) {
        const detail = (record.error ?? record.knownReason ?? "")
            .replace(/\|/g, "\\|")
            .replace(/\n/g, " ")
        const debug = record.debug
            ? [record.debug.json, record.debug.screenshot]
                .filter(Boolean).join(" ")
            : ""
        lines.push(
            `| ${record.group} | ${record.id} | ${record.status} | ${detail} | ${debug} |`,
        )
    }
    writeFileSync(`${base}.md`, lines.join("\n") + "\n")

    process.stdout.write([
        "",
        `Live matrix ${profile.name}: ${ok} ok, ${unknown} new deviation(s), ${known} known deviation(s)`,
        ...GROUP_ORDER.flatMap(group => {
            const inGroup = records.filter(record => record.group === group)
            if (!inGroup.length) return []
            return [
                `  ${group}: ` +
                inGroup.map(record => {
                    if (record.status === "ok") return `${record.id}=ok`
                    if (record.status === "known-deviation")
                        return `${record.id}=known`
                    return `${record.id}=DEV`
                }).join(" "),
            ]
        }),
        `Report: ${base}.md`,
        `JSON:   ${base}.json`,
        ...(records.some(record => record.debug)
            ? [`Debug:  ${debugDir}/<case>.{json,html,png}`]
            : []),
        "",
    ].join("\n"))

}, 60000)

if (!CASES.length) {
    test("no applicable live cases", () => {
        throw new Error(
            `No matrix cases selected for ${profile.id}` +
            (requestedCases.length
                ? ` (requested: ${requestedCases.join(", ")})`
                : ""),
        )
    })
}

for (const testCase of CASES) {
    test(`${profile.id} live matrix: ${testCase.id}`, async () => {
        if (!target) throw new Error("live target is not ready")
        const started = Date.now()
        const knownReason = profile.knownDeviations?.[testCase.id]
        const record: CaseRecord = {
            id: testCase.id,
            group: testCase.group,
            status: "ok",
            durationMs: 0,
        }
        target.startCase(testCase.id)
        process.stdout.write(
            `  ${profile.id} ${testCase.id}${knownReason ? " (known)" : ""}... `,
        )
        setKnownCase(!!knownReason)
        let failure: unknown
        try {
            await resetDocument(profile.fixture ?? CANONICAL)
            await testCase.run({ id: profile.id, editor: profile.focus })
        } catch (error) {
            failure = error
            const message = error instanceof Error
                ? error.message
                : String(error)
            record.error = message
            try {
                record.docText = await target.docText()
            } catch (_) {
                // The document read is diagnostic only.
            }
            try {
                const debug = await captureLiveDebug({
                    caseId: testCase.id,
                    siteId: profile.id,
                    error,
                    outDir: debugDir,
                    target,
                    browser: browser!,
                })
                record.debug = {
                    json: relative(process.cwd(), debug.json),
                    html: debug.html
                        ? relative(process.cwd(), debug.html)
                        : undefined,
                    screenshot: debug.screenshot
                        ? relative(process.cwd(), debug.screenshot)
                        : undefined,
                }
            } catch (_) {
                // Diagnostics are best effort; preserve the case failure.
            }
            if (knownReason) {
                record.status = "known-deviation"
                record.knownReason = knownReason
                process.stdout.write(`known: ${message}\n`)
            } else {
                record.status = "deviation"
                process.stdout.write(`DEVIATION: ${message}\n`)
            }
            if (record.debug) {
                process.stdout.write(`  debug: ${record.debug.json}\n`)
            }
        } finally {
            setKnownCase(false)
            record.durationMs = Date.now() - started
            records.push(record)
            if (record.status === "ok") process.stdout.write("ok\n")
        }
        if (failure && !knownReason) throw failure
    })
}
