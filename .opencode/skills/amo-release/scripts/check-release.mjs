#!/usr/bin/env node
/*
 * Check that the repository is consistent and ready for an AMO release.
 *
 *   node check-release.mjs
 *   node check-release.mjs --expect-artifacts
 *
 * Exits 1 on a blocking problem, 0 otherwise. Warnings are advisory and do not
 * fail the check. Read-only: never modifies files, commits or packages.
 */
import { execFileSync } from "node:child_process"
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs"
import { dirname, join, relative } from "node:path"
import { fileURLToPath } from "node:url"

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "../../../..")
const expectArtifacts = process.argv.includes("--expect-artifacts")
const EXPECTED_ID = "{12592dde-4ffd-491c-bd88-4d144050e12f}"

let failures = 0
let warnings = 0

function pass(message) {
    console.log(`ok    ${message}`)
}

function warn(message) {
    warnings += 1
    console.log(`warn  ${message}`)
}

function fail(message) {
    failures += 1
    console.log(`FAIL  ${message}`)
}

function readJson(path, label) {
    if (!existsSync(path)) {
        fail(`${label} is missing (${relative(ROOT, path)})`)
        return null
    }
    try {
        return JSON.parse(readFileSync(path, "utf8"))
    } catch (error) {
        fail(`${label} is not valid JSON: ${error.message}`)
        return null
    }
}

function nonEmptyString(value) {
    return typeof value === "string" && value.trim().length > 0
}

function listFiles(directory, prefix = "") {
    return readdirSync(directory, { withFileTypes: true }).flatMap(entry => {
        const path = join(directory, entry.name)
        const name = prefix ? `${prefix}/${entry.name}` : entry.name
        return entry.isDirectory() ? listFiles(path, name) : [name]
    })
}

const manifestPath = join(ROOT, "extension/manifest.json")
const manifest = readJson(manifestPath, "extension/manifest.json")
const pkg = readJson(join(ROOT, "package.json"), "package.json")
const lock = readJson(join(ROOT, "package-lock.json"), "package-lock.json")

const version = manifest?.version
if (!version) {
    fail("extension/manifest.json has no version")
} else {
    pass(`extension version ${version}`)
}

// Version sync ---------------------------------------------------------------
if (version) {
    const mismatches = [
        ["package.json", pkg?.version],
        ["package-lock.json", lock?.version],
        ['package-lock.json packages[""]', lock?.packages?.[""]?.version],
    ].filter(([, value]) => value !== version)
    if (mismatches.length) {
        fail(
            `version ${version} is not synced with ` +
                mismatches.map(([name]) => name).join(", "),
        )
    } else {
        pass("package.json and package-lock.json match the extension version")
    }
}

// Manifest invariants --------------------------------------------------------
const gecko = manifest?.browser_specific_settings?.gecko
if (gecko?.id !== EXPECTED_ID) {
    fail(
        `permanent add-on ID changed: expected ${EXPECTED_ID}, found ${gecko?.id ?? "none"}`,
    )
} else {
    pass("permanent add-on ID is unchanged")
}

const collected = gecko?.data_collection_permissions?.required
if (Array.isArray(collected) && collected.length === 1 && collected[0] === "none") {
    pass('manifest declares data_collection_permissions.required: ["none"]')
} else {
    warn(
        "manifest data-collection declaration is not exactly [\"none\"]; " +
            "update amo/metadata.json and amo/REVIEW_NOTES.md before submitting",
    )
}

if (gecko?.strict_min_version) {
    pass(`strict_min_version ${gecko.strict_min_version}`)
} else {
    warn("manifest has no strict_min_version")
}

const contentScript = manifest?.content_scripts?.[0]
if (
    contentScript?.matches?.includes("<all_urls>") &&
    contentScript?.all_frames === true &&
    contentScript?.match_about_blank === true
) {
    pass("content script still targets all URLs, all frames and about:blank")
} else {
    warn(
        "content-script host access changed; update amo/metadata.json approval " +
            "notes and amo/REVIEW_NOTES.md",
    )
}

// Changelog ------------------------------------------------------------------
const changelogPath = join(ROOT, "CHANGELOG.md")
if (!existsSync(changelogPath)) {
    fail("CHANGELOG.md is missing")
} else if (version) {
    const changelog = readFileSync(changelogPath, "utf8")
    const sections = changelog.split(/^##\s+/m).slice(1)
    const section = sections.find(entry => {
        const title = entry.split("\n", 1)[0].trim()
        return [version, `v${version}`, `[${version}]`].includes(title)
    })
    if (!section) {
        fail(`CHANGELOG.md has no "## ${version}" section`)
    } else {
        const bullets = section
            .split("\n")
            .slice(1)
            .filter(line => /^- \S/.test(line.trim()))
        if (bullets.length) {
            pass(`CHANGELOG.md has a ${version} section with ${bullets.length} change(s)`)
        } else {
            fail(`CHANGELOG.md section ${version} has no bullet points`)
        }
    }
}

// AMO listing metadata -------------------------------------------------------
const metadata = readJson(join(ROOT, "amo/metadata.json"), "amo/metadata.json")
if (metadata) {
    const releaseNotes = metadata.version?.release_notes?.["en-US"]
    if (!nonEmptyString(releaseNotes)) {
        fail("amo/metadata.json version.release_notes.en-US is empty")
    } else {
        const lines = releaseNotes
            .split("\n")
            .map(line => line.trim())
            .filter(Boolean)
        const notBullets = lines.filter(line => !/^- \S/.test(line))
        const tooLong = lines.filter(line => line.length >= 100)
        if (notBullets.length) {
            fail(
                "release notes must be one `- item` bullet per line; " +
                    "see CHANGELOG.md for the full list",
            )
        } else if (tooLong.length) {
            fail(
                `release note line is ${tooLong[0].length} characters; ` +
                    "keep every line under 100",
            )
        } else {
            pass(
                `release notes are ${lines.length} bullet(s), each under 100 characters`,
            )
        }
    }
    if (nonEmptyString(metadata.version?.license)) {
        pass(`AMO version license ${metadata.version.license}`)
    } else {
        fail("amo/metadata.json version.license is missing")
    }
    if (nonEmptyString(metadata.summary?.["en-US"])) {
        pass("amo/metadata.json has a summary")
    } else {
        fail("amo/metadata.json summary.en-US is missing")
    }
    if (Array.isArray(metadata.categories) && metadata.categories.length) {
        pass("amo/metadata.json has categories")
    } else {
        fail("amo/metadata.json categories are missing")
    }
    if (!nonEmptyString(metadata.version?.approval_notes)) {
        warn("amo/metadata.json version.approval_notes is empty")
    }
}

// Built payload --------------------------------------------------------------
const buildDir = join(ROOT, "build")
if (!existsSync(buildDir)) {
    warn("build/ is missing; run npm run package:release")
} else {
    const buildManifest = readJson(join(buildDir, "manifest.json"), "build/manifest.json")
    if (version && buildManifest?.version === version) {
        pass("build/manifest.json matches the extension version")
    } else if (buildManifest) {
        fail(
            `build/manifest.json is ${buildManifest.version}; ` +
                `run npm run package:release for ${version}`,
        )
    }

    const required = [
        "content.js",
        "options.html",
        "playground.html",
        "manifest.json",
        "LICENSE",
        "NOTICE.md",
        "icons/vimceratops-16.png",
        "icons/vimceratops-32.png",
        "icons/vimceratops-48.png",
        "icons/vimceratops-96.png",
        "icons/vimceratops-128.png",
    ]
    const missing = required.filter(file => !existsSync(join(buildDir, file)))
    if (missing.length) {
        fail(`build/ is missing ${missing.join(", ")}`)
    } else {
        pass("build/ contains the extension payload, LICENSE and NOTICE.md")
    }

    const testFiles = ["test.html", "test.js", "test-background.js"].filter(file =>
        existsSync(join(buildDir, file)),
    )
    if (testFiles.length) {
        fail(`build/ contains test-harness files: ${testFiles.join(", ")}`)
    } else {
        pass("build/ contains no test-harness files")
    }

    const maps = listFiles(buildDir).filter(file => file.endsWith(".map"))
    if (maps.length) {
        fail(`release build contains source maps: ${maps.join(", ")}`)
    } else {
        pass("release build is map-free")
    }
}

// Artifacts ------------------------------------------------------------------
if (version) {
    const artifacts = [
        join(ROOT, `artifacts/vimceratops-${version}.zip`),
        join(ROOT, `artifacts/vimceratops-${version}-source.zip`),
    ]
    const report = expectArtifacts ? fail : warn
    for (const artifact of artifacts) {
        if (!existsSync(artifact)) {
            report(
                `${relative(ROOT, artifact)} is missing; run ` +
                    (artifact.includes("-source")
                        ? "npm run package:source"
                        : "npm run package:release"),
            )
            continue
        }
        pass(
            `${relative(ROOT, artifact)} (${statSync(artifact).size} bytes)`,
        )
        const built = join(ROOT, "build/manifest.json")
        if (existsSync(built) && statSync(artifact).mtimeMs < statSync(built).mtimeMs) {
            warn(`${relative(ROOT, artifact)} is older than build/; rebuild it`)
        }
    }
}

// Working tree ---------------------------------------------------------------
try {
    const dirty = execFileSync("git", ["status", "--porcelain"], {
        cwd: ROOT,
        encoding: "utf8",
        stdio: ["ignore", "pipe", "ignore"],
    }).trim()
    if (!dirty) {
        pass("working tree is clean")
    } else {
        warn(
            "working tree is dirty; npm run package:source refuses this. " +
                "Commit the release first.",
        )
    }
} catch {
    warn("could not read git status; skipping clean-tree check")
}

console.log(
    `\n${failures ? "NOT READY" : "ready"}: ` +
        `${failures} failure${failures === 1 ? "" : "s"}, ` +
        `${warnings} warning${warnings === 1 ? "" : "s"}`,
)
process.exit(failures ? 1 : 0)
