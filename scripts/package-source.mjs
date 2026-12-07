#!/usr/bin/env node
/*
 * Build the source archive AMO reviewers need for a bundled add-on.
 *
 *   npm run package:source
 *   npm run package:source -- --allow-dirty
 *
 * The archive contains only the sources needed to reproduce `build/` and the
 * XPI. Test fixtures, the built output, node_modules and listing artwork are
 * deliberately excluded.
 */
import { execFileSync } from "node:child_process"
import { existsSync, mkdirSync, readFileSync, statSync, unlinkSync } from "node:fs"
import { dirname, join, relative } from "node:path"
import { fileURLToPath } from "node:url"

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..")
const manifest = JSON.parse(
    readFileSync(join(ROOT, "extension/manifest.json"), "utf8"),
)
const outDir = join(ROOT, "artifacts")
const outFile = join(outDir, `vimceratops-${manifest.version}-source.zip`)
const allowDirty = process.argv.includes("--allow-dirty")

const entries = [
    "src",
    "extension",
    "build.mjs",
    "package.json",
    "package-lock.json",
    "tsconfig.json",
    "README.md",
    "COMMANDS.md",
    "SOURCE.md",
    "LICENSE",
    "NOTICE.md",
]

function run(command, args, options = {}) {
    return execFileSync(command, args, {
        cwd: ROOT,
        encoding: "utf8",
        stdio: ["ignore", "pipe", "pipe"],
        ...options,
    })
}

const missing = entries.filter(entry => !existsSync(join(ROOT, entry)))
if (missing.length) {
    console.error(
        `Cannot package source; missing: ${missing.join(", ")}`,
    )
    process.exit(1)
}

try {
    const dirty = run("git", ["status", "--porcelain"]).trim()
    if (dirty && !allowDirty) {
        console.error(
            "Working tree is dirty. Commit the release first, or pass --allow-dirty for a local test build.\n",
        )
        console.error(dirty)
        process.exit(1)
    }
} catch (error) {
    if (error.code !== "ENOENT") throw error
    console.warn("git not available; skipping clean-tree check")
}

mkdirSync(outDir, { recursive: true })
if (existsSync(outFile)) unlinkSync(outFile)

try {
    run("zip", ["-r", "-9", "-X", outFile, ...entries])
} catch (error) {
    if (error.code === "ENOENT") {
        console.error("The `zip` command is required to build the source archive.")
        process.exit(1)
    }
    throw error
}

const size = statSync(outFile).size
console.log(`source archive: ${relative(ROOT, outFile)} (${size} bytes)`)
