/** Run the live-site matrix probe against a real website.
 *
 * Usage: npm run test:live -- --site notion|jira|cm5|cm6 [--case x,dd]
 *        [--heavy] [--url https://...] [--headless] [--no-prompt] [--fresh]
 *
 * Builds nothing: the newest artifacts-test zip is installed. Rebuild with
 * `npm run build:test && npm run zip:test` after changing the extension.
 */
import { spawn } from "node:child_process"
import path from "node:path"
import { fileURLToPath } from "node:url"

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..")
const jest = path.join(
    root,
    "node_modules",
    ".bin",
    process.platform === "win32" ? "jest.cmd" : "jest",
)

const args = process.argv.slice(2)
const env = { ...process.env }
let site = "notion"
let cases = ""

for (let index = 0; index < args.length; index++) {
    const arg = args[index]
    const next = () => {
        const value = args[++index]
        if (value === undefined) throw new Error(`${arg} needs a value`)
        return value
    }
    if (arg === "--site") site = next()
    else if (arg === "--case" || arg === "--cases") {
        const value = next()
        cases = cases ? `${cases},${value}` : value
    } else if (arg === "--heavy") env.VIMCERATOPS_LIVE_HEAVY = "1"
    else if (arg === "--url") env.VIMCERATOPS_LIVE_URL = next()
    else if (arg === "--headless") env.VIMCERATOPS_LIVE_HEADLESS = "1"
    else if (arg === "--no-prompt") env.VIMCERATOPS_LIVE_NO_PROMPT = "1"
    else if (arg === "--fresh") env.VIMCERATOPS_LIVE_FRESH = "1"
    else if (arg === "--help" || arg === "-h") {
        console.log(
            "Usage: npm run test:live -- --site notion|jira|cm5|cm6 " +
            "[--case x,dd] [--heavy] [--url https://...] [--headless] " +
            "[--no-prompt] [--fresh]",
        )
        process.exit(0)
    } else {
        throw new Error(`Unknown argument ${arg}`)
    }
}

env.VIMCERATOPS_LIVE_SITE = site
if (cases) env.VIMCERATOPS_LIVE_CASES = cases

const child = spawn(
    jest,
    ["--config", "jest.config.live.cjs", "--runInBand", "--verbose"],
    { cwd: root, stdio: "inherit", env },
)
child.on("error", error => {
    console.error("Failed to start Jest:", error)
    process.exit(1)
})
child.on("exit", code => process.exit(code ?? 1))
