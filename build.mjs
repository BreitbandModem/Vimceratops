import { context } from "esbuild"
import { cp, mkdir, readFile, rm, writeFile } from "node:fs/promises"

const outdir = process.env.VIM_EXTENSION_OUTDIR || "build"
const test = !!process.env.VIM_EXTENSION_TEST
const watch = process.argv.includes("--watch")

await rm(outdir, { recursive: true, force: true })
await mkdir(outdir, { recursive: true })
if (test) {
  const manifest = JSON.parse(await readFile("extension/manifest.json", "utf8"))
  manifest.background = { scripts: ["test-background.js"] }
  manifest.permissions = [...new Set([...(manifest.permissions || []), "storage"])]
  await writeFile(`${outdir}/manifest.json`, JSON.stringify(manifest, null, 2))
  await cp("extension/test.html", `${outdir}/test.html`)
  await cp("extension/test.js", `${outdir}/test.js`)
  await cp("extension/test-background.js", `${outdir}/test-background.js`)
} else {
  await cp("extension/manifest.json", `${outdir}/manifest.json`)
}
await cp("LICENSE", `${outdir}/LICENSE`)
await cp("NOTICE.md", `${outdir}/NOTICE.md`)

const options = {
  entryPoints: ["src/content.ts"],
  bundle: true,
  outfile: `${outdir}/content.js`,
  format: "iife",
  platform: "browser",
  target: ["firefox115"],
  sourcemap: true,
  logLevel: "info",
  define: { __VIM_EXTENSION_TEST__: test ? "true" : "false" },
  banner: {
    js: "/* Extracted from Tridactyl (Apache-2.0); see NOTICE.md. */",
  },
}

if (watch) {
  const ctx = await context(options)
  await ctx.watch()
  console.log("watching src/ — rebuild on change")
} else {
  const ctx = await context(options)
  await ctx.rebuild()
  await ctx.dispose()
  console.log("built", outdir)
}
