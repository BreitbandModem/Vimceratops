#!/usr/bin/env node
/*
 * Bump the Vimceratops version everywhere it is recorded.
 *
 *   node bump-version.mjs 0.3.0
 *   node bump-version.mjs 0.3.0 --dry-run
 *
 * AMO takes the version from extension/manifest.json; package.json and the
 * lockfile root must stay in sync so the source archive builds reproducibly.
 * This script edits files only: it never commits, tags or packages.
 */
import { readFileSync, writeFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "../../../..")
const args = process.argv.slice(2)
const dryRun = args.includes("--dry-run")
const version = args.find(arg => !arg.startsWith("--"))

if (!version) {
    console.error("usage: bump-version.mjs <version> [--dry-run]")
    process.exit(2)
}

const semver = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/
if (!semver.test(version)) {
    console.error(
        `invalid version "${version}": use dot-separated integers such as 0.3.0`,
    )
    process.exit(2)
}

const files = {
    manifest: join(ROOT, "extension/manifest.json"),
    package: join(ROOT, "package.json"),
    lock: join(ROOT, "package-lock.json"),
}

function readJson(file) {
    return JSON.parse(readFileSync(file, "utf8"))
}

function writeJson(file, data, original) {
    const indent = original.match(/^\{\n( +)"/)?.[1] ?? "  "
    const trailingNewline = original.endsWith("\n") ? "\n" : ""
    const next = JSON.stringify(data, null, indent) + trailingNewline
    if (!dryRun) writeFileSync(file, next)
    return next
}

const manifestText = readFileSync(files.manifest, "utf8")
const packageText = readFileSync(files.package, "utf8")
const lockText = readFileSync(files.lock, "utf8")

const manifest = JSON.parse(manifestText)
const pkg = JSON.parse(packageText)
const lock = JSON.parse(lockText)

const previous = manifest.version
const versions = new Set([
    previous,
    pkg.version,
    lock.version,
    lock.packages?.[""]?.version,
].filter(Boolean))
if (versions.size > 1) {
    console.warn(
        `warning: version files were already out of sync: ${[...versions].join(", ")}`,
    )
}

const previousParts = String(previous).split(".").map(Number)
const nextParts = version.split(".").map(Number)
const downgrade =
    nextParts[0] < previousParts[0] ||
    (nextParts[0] === previousParts[0] && nextParts[1] < previousParts[1]) ||
    (nextParts[0] === previousParts[0] &&
        nextParts[1] === previousParts[1] &&
        nextParts[2] <= previousParts[2])
if (downgrade) {
    console.error(
        `refusing to move from ${previous} to ${version}; AMO needs a higher version for each signed release`,
    )
    process.exit(1)
}

manifest.version = version
pkg.version = version
lock.version = version
if (lock.packages?.[""]) lock.packages[""].version = version

writeJson(files.manifest, manifest, manifestText)
writeJson(files.package, pkg, packageText)
writeJson(files.lock, lock, lockText)

console.log(
    `${dryRun ? "would bump" : "bumped"} ${previous} -> ${version}` +
        ` in extension/manifest.json, package.json, package-lock.json`,
)
