# Development

Build, test and release notes for Vimceratops. User-facing documentation lives
in [README.md](README.md), and open work is tracked in
[docs/ROADMAP.md](docs/ROADMAP.md).

## Requirements

- Node.js 24 or newer
- npm 11 or newer
- Firefox and a matching geckodriver for the Selenium tests (`web-ext` and
  `selenium-webdriver` are dev dependencies)
- The checked-in `package-lock.json`

## Setup and build

```sh
npm ci
npm run build
npx web-ext run --source-dir build
```

Or load `build/manifest.json` temporarily via
`about:debugging#/runtime/this-firefox`.

| Command | Purpose |
| --- | --- |
| `npm run build` | Production bundle and copied manifest/icons into `build/` |
| `npm run build:dev` | Same, with a source map |
| `npm run watch` | Rebuild on change |
| `npm run typecheck` | `tsc --noEmit` |
| `npm run metrics` | Print the adapter-v2 architecture metrics (trend report) |

The production bundle resolves `./testhook` to a no-op module, so it has no
test-hook or `browser.storage` references. Release builds ship no source map.

## Tests

```sh
npm test                 # unit tests (jsdom)
npm run test:e2e         # full editor/e2e matrix
npm run test:e2e:serial  # single-process e2e path
npm run e2e              # package smoke test, 16 checks
npm run e2e:tridactyl    # smoke with a Tridactyl artifact installed, 19 checks
npm run test:live -- --site notion   # on-demand real-site matrix probe (manual login)
```

At the time of writing the unit suite has 36 files and 456 tests (6 capability skips in the adapter conformance suite). The e2e
suite has 60 Jest files (59 suites), including the ProseMirror, Quill, Slate, Lexical,
CodeMirror 5, CodeMirror 6, Ace, Datadog and plain-field sandboxes, iframes, shadow roots,
hostile fixtures and the commandline.

The architecture ratchet in `tests/architecture.test.ts` pins the command-layer
boundary: a new substrate check in a command module, a retired-layer import, or
a larger count in a listed file fails CI. `npm run metrics` prints the live
numbers; fixing a file means deleting its entry from the `DEBT` tables. The
lists may only shrink.

`HEADED=1` watches either suite. The smoke test installs the production zip in
a fresh headless profile, serves `tests/fixture.html`, and drives real
WebDriver keys.

**Known timing flakes.** The full matrix runs up to nine headless Firefoxes
at once on this machine, and one suite occasionally flakes under that load
(observed once: `editor_open_lines_page`'s nested-list case under full
overlap). If a single suite fails on an otherwise green run, re-run it in
isolation before investigating:
`npx jest --config jest.config.e2e.cjs --runInBand <suite>`.

The first two CI runs proved the point three times over, in three suites
that all pass in isolation. A standard runner has four cores, so the default
overlap (five matrix shards plus two Jest workers) peaked at seven Firefoxes.
Most failures shared one race: F8 was sent before the content script had
finished its settings read and test-config apply, so `activate()` silently
dropped it. The frame-reload test had a second race: its wait matched the
outgoing document while the reload was in flight. The test build now
publishes `data-vimceratopsGuestReady` once both halves are in place;
`EditorSession.press()`, `sendF8()` (used by every old-style suite),
`openEditorPage()` and the hidden-frame helpers wait for it, and the reload
test marks the old document and waits for a document without the marker. CI
runs the matrix and worker lanes sequentially (`E2E_OVERLAP=0`); wall time is
about the same on a saturated runner. The mode-wait budget remains
load-proofed (15 s, `waitForMode`), and `E2E_WORKERS` / `E2E_SHARDS` lower the
pressure further if needed.

### End-to-end suite

`npm run test:e2e` builds a test-only extension (a harness page plus a
storage-backed config shim), zips it to `artifacts-test/`, and runs Selenium
with a shared browser per file. Run the sandbox install once per checkout:

```sh
npm run sandboxes:install
```

`test:e2e` rebuilds the sandbox bundles itself into `e2e/sandboxes/dist/`
(gitignored). The matrix runs in five sandbox shards while the other e2e suites
use Jest workers:

- `E2E_WORKERS` — non-matrix Jest workers, default half the CPUs (max 4)
- `E2E_SHARDS` — matrix processes, default 5 (max 5)
- `E2E_OVERLAP=0` — run the matrix shards and the rest sequentially
- `SANDBOX_HEAVY=1` — include the heavy sandbox cases

The sandbox contract, registry and instructions for adding an editor or a
capability are in [e2e/sandboxes/README.md](e2e/sandboxes/README.md). The
capability manifest is `e2e/sandboxes/capabilities.ts`; the browser-free
coverage gate is `tests/matrix_coverage.test.ts`.

The matrix cases and the target contract live in `e2e/matrix.ts`; the local
suite binds them to a sandbox through `e2e/sandbox_target.ts`.

### Live website probe

`npm run test:live -- --site notion`, `--site jira`, `--site cm5` and
`--site cm6` run the same matrix against a real website, outside CI. It
launches a Firefox with the newest `artifacts-test` zip (run
`npm run build:test && npm run zip:test` after extension changes), opens the
profile URL, and waits for you to log in and navigate to a disposable test
page (Notion and Jira). Press Enter in the terminal and the matrix starts on
the open tab.

The CM5 and CM6 profiles use the public CodeMirror playgrounds
(`https://codemirror.net/5/` and `https://codemirror.net/`) with no login:
they skip the prompt, reset the fixture through the model probe, and can run
unattended with `--headless`:

```sh
npm run test:live -- --site cm5 --headless
npm run test:live -- --site cm6 --headless
```

Options: `--case x,dd` (subset), `--heavy`, `--url <url>` (override the start
URL), `--headless` and `--no-prompt` (local fixture development), `--fresh`
(ignore the saved login and log in again).

Login reuse: after login the runner saves the site's cookies and localStorage
to `artifacts-live/sessions/<site>.json` (gitignored, plaintext, mode 0600)
and restores them into the next run's fresh browser. If the saved site page
appears at the saved URL, the run prompts only with Enter instead of a full
login; if the session redirects to the identity host, it falls back to the
normal manual login. A site can use `ready` to name a page-level marker when
its editor only opens in a dialog (Jira); delete the session file or pass
`--fresh` to start clean.

How it fits together:

- `e2e/live/sites.ts` lists profiles; `e2e/live/notion.ts` is the Notion
  profile (block editor, selectors, timeouts), `e2e/live/jira.ts` is the Jira
  Cloud profile (ProseMirror description/comment editor), and
  `e2e/live/codemirror5.ts` / `e2e/live/codemirror6.ts` are the public
  CodeMirror playground profiles. `public: true` marks a profile with no
  login (skip prompt and session restore); `resetMode: "probe"` seeds the
  fixture through the model API instead of native typing, since playgrounds
  enable auto-close/input rules. A profile can add `cases` for live-only
  structure checks; `e2e/live/jira_cases.ts` covers soft-line promotion, which
  the shared text matrix cannot distinguish from a soft break inside one
  paragraph.
- The profile injects a page probe (`e2e/live/notion_probe.js`,
  `jira_probe.js`, `codemirror5_probe.js` or `codemirror6_probe.js`) that
  defines `window.__vimLive`: block text, DOM selection offsets, caret
  placement and in-page selection helpers. The Notion probe mirrors the
  extension's Notion block/leaf view and explicitly excludes the page title
  (scope `.notion-page-content`, skip `[aria-roledescription="page title"]` /
  `[placeholder="New page"]` / `[placeholder="Untitled"]` /
  `.notion-page-title*`). The Jira probe mirrors the ProseMirror block model,
  including soft `<br>` breaks, inline `<span class="code">` backticks and
  Jira's smart-quote input rules; real DOM changes may need probe updates.
  For Jira, open a disposable issue in edit mode and leave the description
  (or comment) editor visible before pressing Enter. The CodeMirror probes
  read the editor model directly: CM5 through `.CodeMirror`'s
  `wrapper.CodeMirror` instance and CM6 through the playground's
  `window.view`, confirming the same discovery channels the extension
  bridges use.
- `e2e/live/target.ts` implements `MatrixTarget` on top of that probe. Fixture
  reset drives the real UI: it briefly disables the extension (through the
  test harness), selects all editor content, deletes it, refocuses the first
  body block, and types the fixture with native keys so the site creates its
  own blocks. Extension changes and fixture typing are real edits and may
  autosave — always use a throwaway workspace/page.
- `e2e/live/run.live.ts` runs the applicable cases one by one, records each
  deviation with its error and document snapshot, and writes
  `artifacts-live/<site>-<timestamp>.{md,json}` (gitignored). A profile's
  `knownDeviations` map marks baseline failures as known; new deviations still
  fail the run. The Jest config is `jest.config.live.cjs`, so these files never
  run under `npm run test:e2e`.
- Each failed case also writes a diagnostic bundle to
  `artifacts-live/debug/<site>-<timestamp>/<case>.{json,html,png}` and links
  it from the report. The JSON contains the error, extension settings, field
  mode/guest state, the probe's block/selection view, block summaries, HTML
  snippets for the title/active block/page content, the case action timeline,
  and (when available) a screenshot path; the HTML is a readable view of the
  same data. These files are meant to be attached to a bug report or handed
  to an agent when diagnosing a real-site deviation.

### Full verification

```sh
npm run typecheck
npm test
npm run test:e2e
npm run e2e
npm run lint
```

### Continuous integration

[.github/workflows/ci.yml](.github/workflows/ci.yml) runs on pushes to `main`
and on pull requests. The `check` lane does `typecheck`, the unit suite, the
build and `web-ext lint` in that order; the `e2e` lane installs the sandbox
dependencies (cached on `e2e/sandboxes/package-lock.json`), prints the Firefox
and `selenium-webdriver` versions, then runs the full headless suite with the
matrix and worker lanes sequentially (`E2E_OVERLAP=0`). The first run showed
that a four-core runner cannot carry the default overlap. The workflow
comments cover the remaining tuning knobs (`E2E_WORKERS`, `E2E_SHARDS`) for
slow or flaky runners.

If a test run is interrupted, check for leaked browsers:

```sh
pgrep -af '^/home/matthias/.cache/selenium/geckodriver/'
pgrep -af '^/usr/lib/firefox/firefox --marionette --headless'
```

## Architecture

A diagram-first walkthrough of the runtime, the build and all three test
tiers lives in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md). The compact
module map:

`src/content.ts` is the entry point in every frame. It waits for settings,
resolves the focused editor through `src/target.ts`, tokenises keys in
`src/keys.ts`, matches them in `src/keymap.ts`/`src/keymaps.ts`, and dispatches
commands through `src/router.ts` to the extracted engine in `src/vim/`.

```
src/vim/             extracted engine (Apache-2.0, see NOTICE.md)
src/editor_utils.ts  extracted element helpers
src/state.ts         guest mode, register, current editor
src/keys.ts          KeyboardEvent -> key token
src/keymap.ts        prefix-aware map matcher
src/keymaps.ts       default normal/visual/line/operator maps
src/target.ts        editor resolution, safe-field exclusion, Notion/iframes
src/router.ts        command metadata, registers, mode transitions
src/commandline.ts   top-frame / and ? prompt and iframe channel
src/ui.ts            mode badge and cross-frame status channel
src/settings.ts      typed settings, site matching and storage
src/theme.ts         palette and text-contrast helper
src/options.ts       options page form
src/content.ts       listeners, activation, release, parser loop
src/host.ts          optional Tridactyl transport, discovery and release
src/host_action.ts   host-action suspend/run/restore lifecycle
src/selection.ts     direction-aware selection snapshot/restore
src/testhook.ts      test-build config plumbing (no production behaviour)
build.mjs            esbuild bundle + manifest/icon copy
extension/           manifest, icons, options page and test harness
docs/                developer reference and roadmap
amo/                 listing metadata, reviewer notes and screenshots
scripts/             source archive and e2e packaging
SOURCE.md            reviewer build instructions (also inside the source zip)
tests/               unit tests, package fixture and smoke tests
e2e/                 full ported suite, harness and editor sandboxes
contrib/             Tridactyl coexistence rc and example stylesheet
```

Site-specific behaviour belongs in the `SitePolicy` seam in
`src/vim/sites.ts`; commands and the router stay site-agnostic. Settings live
in `browser.storage.local` and are read through `settingsReady`.

## Tridactyl coexistence

[contrib/tridactylrc](contrib/tridactylrc) contains the minimum unbind and
mode-indicator settings. The optional host bindings at the end are inert on a
stock Tridactyl build.

## Release and packaging

```sh
npm run typecheck
npm test
npm run package:release   # build/ + artifacts/vimceratops-<version>.zip
npm run lint              # web-ext lint
npm run package:source    # AMO source archive (refuses a dirty tree)
```

`npm run package:source` writes
`artifacts/vimceratops-<version>-source.zip` with `SOURCE.md`, the lockfile and
the exact build instructions AMO reviewers need. `npm run amo:screenshots`
regenerates the listing screenshots from `amo/screenshot.html`.

The signing checklist, permanent add-on ID and AMO credentials are in
[docs/RELEASING.md](docs/RELEASING.md). Listing metadata and reviewer notes are
in [amo/README.md](amo/README.md). Bump `version` in `package.json`,
`extension/manifest.json` and `amo/metadata.json` together, add a
`CHANGELOG.md` section, commit, and package from the clean commit.

## Documentation map

| File | Audience |
| --- | --- |
| [README.md](README.md) | Users: install, quick start, settings, theming |
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | Contributors: full runtime and test architecture |
| [docs/CODEMIRROR6_PLAN.md](docs/CODEMIRROR6_PLAN.md) | Contributors: planned CodeMirror 6 model adapter |
| `DEVELOPMENT.md` | Contributors: build, test, architecture, release |
| [COMMANDS.md](COMMANDS.md) | Users: keymap command and motion reference |
| [docs/ROADMAP.md](docs/ROADMAP.md) | Contributors: open work and deferred items |
| [docs/RELEASING.md](docs/RELEASING.md) | Maintainers: AMO signing checklist |
| [SOURCE.md](SOURCE.md) | AMO reviewers: reproducible build |
| [e2e/sandboxes/README.md](e2e/sandboxes/README.md) | Contributors: editor matrix |
| [NOTICE.md](NOTICE.md) | Everyone: upstream attribution |

## Compatibility notes

- The product targets Firefox desktop. `openOrClosedShadowRoot`, the
  page-realm synthetic-key dispatcher and the manifest need a platform layer
  before a Chromium port; see the roadmap.
- Default (canvas) Google Docs is unsupported. The accessibility editor is the
  supported path.
- Named registers are out of scope; the unnamed register is the source of
  truth for `p`/`P`.
- CodeMirror 5 is supported through its `.CodeMirror` wrapper expando. Other
  hidden-textarea editors stay deferred until a real target appears.
