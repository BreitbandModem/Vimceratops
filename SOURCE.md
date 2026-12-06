# Source build instructions

This archive contains the source needed to reproduce the `build/` directory
and the signed XPI submitted to addons.mozilla.org (AMO).

## Requirements

- Node.js 24 or newer (the current AMO reviewer environment uses Node 24)
- npm 11 or newer
- The checked-in `package-lock.json`

## Build

From the archive root:

```sh
npm ci
npm run build
npx web-ext build --source-dir build --artifacts-dir web-ext-artifacts --overwrite-dest
```

`npm run build` writes the exact extension payload to `build/`. The second
command packages that directory into a `.zip`; this is the file AMO validates
and signs.

The production build uses no source map by default. For a local debug build
with a map:

```sh
npm run build:dev
```

## What is in the bundle

- `src/content.ts` is bundled with esbuild into `build/content.js`.
- `extension/manifest.json` is copied as-is.
- `extension/icons/vimceratops-{16,32,48,96,128}.png` are copied to
  `build/icons/`; the 512px listing icon is not shipped in the XPI.
- `LICENSE` and `NOTICE.md` are copied into the package.

The production build resolves the `./testhook` import to
`src/testhook.prod.ts`, a no-op module, so the test-harness code and its
`browser.storage` references are not in the bundle. The `extension/test*`
files and the `storage` permission are only added by the test build. The
production manifest does not request the `storage` permission.

The test harness (`extension/test*.js`, `tests/`, `e2e/`) is not part of the
built extension and is not required to reproduce the XPI.

## Third-party code

The Vim engine is extracted from Tridactyl, and the Google Docs accessibility
recipe is adapted from Vim-For-Docs. Both are Apache-2.0; see `NOTICE.md` and
`LICENSE`. The icon files in `extension/icons/` are original Vimceratops
assets under the same Apache-2.0 license; see `extension/icons/LICENSE`.
esbuild is a build-time dependency and is not shipped.
