// Bundle the sandbox editors into self-contained IIFEs. The root esbuild is
// used; the editor libraries live in this workspace's node_modules.
import { build } from "esbuild"
import { mkdir } from "fs/promises"
import { dirname, join } from "path"
import { fileURLToPath } from "url"

const here = dirname(fileURLToPath(import.meta.url))
const dist = join(here, "dist")
await mkdir(dist, { recursive: true })

const common = {
    bundle: true,
    format: "iife",
    platform: "browser",
    target: ["firefox121"],
    define: { "process.env.NODE_ENV": '"production"' },
    logLevel: "info",
}

await Promise.all([
    build({
        ...common,
        entryPoints: [join(here, "prosemirror-jira.js")],
        outfile: join(dist, "prosemirror-jira.js"),
    }),
    build({
        ...common,
        entryPoints: [join(here, "slate-discord.jsx")],
        outfile: join(dist, "slate-discord.js"),
        loader: { ".jsx": "jsx" },
    }),
    build({
        ...common,
        entryPoints: [join(here, "quill-slack.js")],
        outfile: join(dist, "quill-slack.js"),
    }),
])
