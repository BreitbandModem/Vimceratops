// Bundle the sandbox editors into self-contained IIFEs. The root esbuild is
// used; the editor libraries live in this workspace's node_modules.
// `registry.ts` is the single list of editors to build.
import { build, transform } from "esbuild"
import { mkdir, readFile } from "fs/promises"
import { dirname, join } from "path"
import { fileURLToPath } from "url"

const here = dirname(fileURLToPath(import.meta.url))
const dist = join(here, "dist")
await mkdir(dist, { recursive: true })

/** Load the type-only registry without a TypeScript loader: esbuild strips
 * the types, then Node imports the tiny ES module from a data URL. */
async function loadRegistry() {
    const source = await readFile(join(here, "registry.ts"), "utf8")
    const { code } = await transform(source, {
        loader: "ts",
        format: "esm",
        target: "node18",
    })
    return import(
        `data:text/javascript;base64,${Buffer.from(code).toString("base64")}`
    )
}

const { SANDBOXES, bundleFile } = await loadRegistry()

const common = {
    bundle: true,
    format: "iife",
    platform: "browser",
    target: ["firefox121"],
    define: { "process.env.NODE_ENV": '"production"' },
    // CodeMirror 5 ships its stylesheet separately; the sandbox bundle is
    // injected as a script, so CSS imports are inlined as text.
    loader: { ".css": "text" },
    logLevel: "info",
}

await Promise.all(
    SANDBOXES.map(sandbox =>
        build({
            ...common,
            entryPoints: [join(here, sandbox.bundle)],
            outfile: join(dist, bundleFile(sandbox)),
        }),
    ),
)
