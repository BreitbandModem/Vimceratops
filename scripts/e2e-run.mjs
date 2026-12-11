/** Run the local e2e suite with the two expensive dimensions in parallel:
 * the capability matrix is split by sandbox, and the rest of the suites run
 * in Jest workers. Each browser is isolated, and every local page server
 * already binds an ephemeral port, so the files do not share state.
 *
 * E2E_WORKERS controls the non-matrix Jest workers (default: half the CPUs,
 * capped at 4). E2E_SHARDS controls how many matrix processes run at once
 * (default: 5, capped by the group table below).
 */
import { spawn } from "node:child_process"
import { cpus } from "node:os"
import path from "node:path"
import { fileURLToPath } from "node:url"

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..")
const jest = path.join(
    root,
    "node_modules",
    ".bin",
    process.platform === "win32" ? "jest.cmd" : "jest",
)

const clamp = (value, min, max) => Math.max(min, Math.min(max, value))
const cpuCount = cpus().length
const workers = clamp(
    Number(process.env.E2E_WORKERS) || Math.floor(cpuCount / 2),
    1,
    4,
)
const shardCount = clamp(Number(process.env.E2E_SHARDS) || 5, 1, 5)

/** Groups are roughly balanced by observed runtime; Slate has the slowest
 * placements, while Docs is a single key-only case. */
const MATRIX_GROUPS = [
    ["slate", "docs"],
    ["quill", "prosemirror"],
    ["lexical", "cm6", "ace"],
    ["list", "notion", "textarea"],
    ["contenteditable", "input", "datadog"],
]

/** Merge adjacent groups when fewer shards are requested. */
function buckets(groups, count) {
    if (count >= groups.length) return groups
    const result = Array.from({ length: count }, () => [])
    const order = [...groups].sort((a, b) => b.length - a.length)
    for (const group of order) {
        const target = result.reduce((smallest, bucket) =>
            bucket.length < smallest.length ? bucket : smallest)
        target.push(...group)
    }
    return result
}

function runJest(args, env = {}) {
    return new Promise(resolve => {
        const child = spawn(jest, args, {
            cwd: root,
            stdio: "inherit",
            env: { ...process.env, ...env },
        })
        child.on("error", error => {
            console.error("Failed to start jest:", error)
            resolve(1)
        })
        child.on("exit", code => resolve(code ?? 1))
    })
}

function matrixArgs(sandboxes) {
    const filter = `^(${sandboxes.join("|")}) matrix:`
    return [
        "--config", "jest.config.e2e.cjs",
        "--runInBand",
        "--silent",
        "e2e/editor_sandboxes.local.test.ts",
        "-t", filter,
    ]
}

const shards = buckets(MATRIX_GROUPS, shardCount)
const started = Date.now()

console.log(
    `Running the matrix in ${shards.length} shard(s): ` +
    shards.map(group => group.join(", ")).join(" | "),
)
const runMatrix = () => Promise.all(
    shards.map(group => runJest(matrixArgs(group), { MATRIX_SHARD: "1" })),
)

const runRemaining = () => Promise.all([
    // The custom page-specific tests share the matrix file but depend on
    // fresh pages and their own listeners; run them separately from shards.
    runJest([
        "--config", "jest.config.e2e.cjs",
        "--runInBand",
        "--silent",
        "e2e/editor_sandboxes.local.test.ts",
        "-t", "^(?!.* matrix:)",
    ], { MATRIX_SHARD: "1" }),
    runJest([
        "--config", "jest.config.e2e.cjs",
        `--maxWorkers=${workers}`,
        "--testPathIgnorePatterns", "editor_sandboxes\\.local\\.test\\.ts$",
    ]),
])

// Matrix shards and the rest are independent browser sets. Overlapping them
// is faster but raises the peak Firefox count; E2E_OVERLAP=0 restores the
// lower-memory sequential path.
let matrixCodes
let remainingCodes
if (process.env.E2E_OVERLAP !== "0") {
    ;[matrixCodes, remainingCodes] = await Promise.all([
        runMatrix(),
        runRemaining(),
    ])
} else {
    matrixCodes = await runMatrix()
    console.log("\nRunning the remaining e2e suites...")
    remainingCodes = await runRemaining()
}

const failed = matrixCodes.some(code => code !== 0) ||
    remainingCodes.some(code => code !== 0)
const seconds = ((Date.now() - started) / 1000).toFixed(1)
console.log(`\nE2E finished in ${seconds}s with ${workers} suite worker(s).`)
if (failed) process.exitCode = 1
