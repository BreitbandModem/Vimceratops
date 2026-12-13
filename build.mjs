import { context } from "esbuild"
import { cp, mkdir, readFile, rm, writeFile } from "node:fs/promises"
import { resolve } from "node:path"

const outdir = process.env.VIM_EXTENSION_OUTDIR || "build"
const test = !!process.env.VIM_EXTENSION_TEST
const watch = process.argv.includes("--watch")
// Release builds are deliberately map-free so the XPI stays small. Use
// `npm run build:dev` (VIM_EXTENSION_SOURCEMAP=1) when debugging locally.
const sourcemap = test || watch || !!process.env.VIM_EXTENSION_SOURCEMAP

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
await cp("extension/options.html", `${outdir}/options.html`)
await cp("extension/playground.html", `${outdir}/playground.html`)
await mkdir(`${outdir}/icons`, { recursive: true })
for (const size of [16, 32, 48, 96, 128])
  await cp(
    `extension/icons/vimceratops-${size}.png`,
    `${outdir}/icons/vimceratops-${size}.png`,
  )

/** Replace the test harness with a no-op in production. Keeping the real
 * module out of the bundle also removes its test-storage references. The
 * production manifest does request `storage` (for settings); the win is that
 * the test-only keys and config plumbing never reach the shipped bundle. */
const productionTesthook = {
  name: "production-testhook",
  setup(build) {
    build.onResolve({ filter: /^\.\/testhook$/ }, () => ({
      path: resolve("src/testhook.prod.ts"),
    }))
  },
}

const options = {
  entryPoints: ["src/content.ts", "src/options.ts"],
  bundle: true,
  outdir,
  format: "iife",
  platform: "browser",
  target: ["firefox115"],
  sourcemap,
  logLevel: "info",
  plugins: test ? [] : [productionTesthook],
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
