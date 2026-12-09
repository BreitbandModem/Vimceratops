# Next steps — Vimceratops

Snapshot: 2026-12-09; Tridactyl external bindings added 2026-12-09. This is the
handover/roadmap for the standalone Vim editor extension at
`~/git/vimceratops`.

The extraction is complete enough to use daily on Notion, and Docs' hidden
accessibility editor works with the mode label now mirrored into the top
frame. The full POC test suite is ported and green. This document records
what is done, what is known to be missing, and the order I would tackle it in.

The release checklist lives separately in `publish.md`; treat that as the
source of truth for AMO signing and the permanent extension ID.

## Current state

Verified in the repo:

- TypeScript clean (`npm run typecheck`).
- **291/291** unit tests (`npm test`).
- **58/58 e2e suites, 304/304 tests** (`npm run test:e2e`), including the
  real ProseMirror/Quill/Slate sandboxes, iframes, shadow roots, hostile
  fixtures, yanks and the commandline.
- **16/16** package smoke checks (`npm run e2e`).
- **20/20** coexistence smoke checks with the newest Tridactyl artifact
  installed, including the real host-hint round trip, a Slack-like external
  binding, `hintRules` narrowing the default visual-line hint, and
  insert/input `<Escape>` unbound (`node tests/smoke.cjs --tridactyl`).
- Tridactyl's own **884/884** unit tests, typecheck, build and zip pass on the
  `feature/external-api` branch.
- `web-ext lint` clean.
- The built zip ships `LICENSE` and `NOTICE.md`.

What works:

- Insert/normal in inputs, textareas and contenteditables; the extracted
  block model for logical lines, operators, visual/visual-line modes and
  text objects.
- Notion: block-crossing `j`/`k`, unit walks, `dd`, all via the engine. The
  maintainer confirmed it works on real `notion.com`.
- Google Docs: the accessibility mirror path works; the badge and
  `data-vimceratops-field-mode` are mirrored from the hidden iframe into
  the top frame. Default (canvas) Docs is still unsupported.
- `/` and `?` open an in-page commandline prompt. The prompt is rendered in
  the top frame even when the editor is in an iframe; the query is routed
  back to the editor's frame over a postMessage channel and the caret and
  selection are restored there.
- Cross-frame mode status: a top-frame badge for editors in iframes,
  including cross-origin frames.
- Settings and per-site control: options page, `browser.storage.local`, host
  and regex rules, sensitive-field opt-in, badge styling and keymap
  overrides.
- Coexistence: guest owns Escape in insert, second Escape blurs (configurable),
  next key reaches Tridactyl/page normal. `contrib/tridactylrc` has the
  unbind. With the patched Tridactyl, `f` in visual/visual-line mode runs the
  host hint and restores the editor, selection and mode.

Known limitations and accepted trade-offs:

- No toolbar popup yet; the options page is the only settings surface. Settings
  are local to the profile and there is no export/import UI.
- A sensitive-field opt-in applies globally, not per site.
- The commandline prompt is created in the top frame. A child frame asks
  over postMessage; the top frame renders the prompt and sends the query
  back to the requesting frame. If the top document has no content script
  (a privileged page), the child falls back to a local prompt after 500 ms.
- Counts only repeat simple commands; operator counts are not implemented
  (the POC did not implement them either).
- The unnamed register is the source of truth for `p`/`P`; deletes and
  changes fill it, system clipboard writes are limited to explicit yanks,
  and clipboard read is missing.
- No `:` ex command line, macros, dot-repeat, or marks.
- Default (canvas) Google Docs is unsupported.
- The recommended rc hides Tridactyl's insert/input indicator so it cannot
  disagree with the guest badge. The static global Escape unbind remains. The
  narrow Tridactyl host API (`ping`, `mode`, `unfocus`, `hint`, `bindings`,
  `runbinding`) is implemented on the local fork branch
  `feature/external-api`; it replaces the blur-based release, adds host hints,
  and lets site-specific Tridactyl external bindings run while the guest owns
  the keyboard. A claim/stand-down protocol remains deferred, because current
  evidence does not justify its persistent ownership state.
- Firefox-only: `openOrClosedShadowRoot`, the page-realm synthetic-key
  dispatcher and MV2 manifest need a platform layer for Chromium.
- The production bundle resolves `./testhook` to a no-op module, so it has no
  test-hook or `browser.storage` references. Release builds ship no source
  map; `npm run build:dev` keeps one for debugging.
- `publish.md` is user-authored and should be kept as the release source of
  truth.

## Recommended order

### P0. Release readiness / daily use

Do this before the first signed build; the ID is permanent.

1. The permanent AMO ID is chosen:
   `{12592dde-4ffd-491c-bd88-4d144050e12f}`. Keep it unchanged in
   `extension/manifest.json`; see `publish.md`.
2. The name is decided: **Vimceratops**.
3. Icons are in `extension/icons/` (`vimceratops-16` through `-128`, plus the
   `-512` listing icon) and are copied into the build by `build.mjs`.
4. AMO listing assets are in `amo/`: metadata, reviewer notes and screenshots.
   `npm run package:source` builds the source archive reviewers need.
5. Bump `version`, run `npm run package:release`, `npm run lint` and
   `npm run package:source`, then sign an unlisted XPI for daily use (or a
   listed one for AMO). Follow `publish.md`.
6. Commit the release before packaging; the source archive script refuses a
   dirty tree.

Acceptance: a signed unlisted XPI installs in a clean profile; Notion and
Docs accessibility work; `LICENSE`/`NOTICE.md` are in the package.

### P1. Settings and per-site control (done)

The layer is no longer global-on-every-editable.

**Scope decisions:** allow-by-default with a deny list; `browser.storage.local`
(per-machine site lists; no sync); options page first, toolbar popup and
export/import deferred; keybindings as advanced JSON only.

**Settings schema** (`src/settings.ts`; absent keys keep the current value so
new defaults reach existing users):

| Key | Type | Default | Purpose |
| --- | --- | --- | --- |
| `enabled` | boolean | `true` | Global kill switch. |
| `defaultEnabled` | boolean | `true` | Policy for sites with no matching rule. |
| `sites` | `{ pattern: string; enabled: boolean }[]` | `[]` | First match wins. `/regex/`, host, `*.host` or a pasted URL. |
| `includeSensitiveFields` | boolean | `false` | Opt in to password/payment/autocomplete-hinted fields. |
| `blockUnmapped` | boolean | `true` | Swallow unmapped editing keys in normal mode. |
| `escapeReleases` | boolean | `true` | Second Escape in normal blurs the editor back to the page/Tridactyl. |
| `insertEscapeKey` | string | `"Escape"` | Single key that leaves insert; remap it to pass Escape through to the page. `Ctrl-[` stays an alias. |
| `badgeEnabled` | boolean | `true` | Show the mode badge. |
| `badgePosition` | `"bottom-right" \| "bottom-left" \| "top-right" \| "top-left"` | `"bottom-right"` | Badge corner. |
| `badgeColours` | `Partial<Record<Mode, string>>` | `{}` (theme palette) | Per-mode background colour; text contrast is computed. |
| `badgeShowSuffix` | boolean | `true` | Show pending keys/counts in the badge. |
| `ringEnabled` | boolean | `true` | Draw a mode-coloured ring around the focused editor. |
| `customCss` | string | `""` | User stylesheet injected into enabled pages; empty means off. Capped at 256 KB. |
| `debug` | boolean | `false` | `console.info` activation/release logs. |
| `keymaps` | `Partial<Record<Mode, Record<string, string>>>` | `{}` | Overrides merged over the defaults; an empty command removes a mapping. |
| `hintRules` | `{ pattern; selector?; excludeSelector?; textFilter?; includeDefaultHintables? }[]` | `[]` | Ordered per-site targets for the default visual/visual-line `f` hint. |

**Implemented:**

- `src/settings.ts`: typed defaults, host/regex matching, first-match policy,
  merge-only-present-keys, `saveSettings`, storage change subscription and a
  `settingsReady` promise. `src/theme.ts` holds the badge palette and the
  contrast helper.
- Activation is gated in `content.ts` (boot waits for `settingsReady`, every
  handler refuses a denied site) and `target.ts` (sensitive-field opt-in).
  Key and focus handlers cannot edit a denied site.
- `ui.ts` applies badge visibility, corner, suffix and per-mode colour at paint
  time; the field-mode attribute and mode-colour variable are always exposed
  while an editor is active. The badge exposes stable classes and label spans
  for custom CSS, enforces `badgeEnabled` above stylesheets, and hides while
  hovered.
- `style.ts` injects the built-in ring and the user stylesheet into enabled
  frames; `content.ts` reapplies them on storage changes and skips denied
  sites. The ring uses the mode colour and a dashed outline for pending states.
- `frame.ts` marks the options-page playground as a top-level, always-enabled
  frame. `playground.html` loads the real `content.js`; the options page sends
  unsaved settings to it in memory, so the real badge, field ring, commandline
  and keymaps can be tested live. The options page also loads `content.js`
  itself and scopes editing to the marked CSS/keymap textareas, so the
  configuration can be edited with the extension itself.
- `keymaps.ts` rebuilds normal/visual/line/operator/insert maps after settings
  change; keys and commands are validated before storage.
- `extension/options.html` + `src/options.ts` cover General, Sites, Appearance,
  Playground, Custom CSS and advanced JSON keymaps, with switch
  toggles, a foldable keymap example, inline help for the active-mode hook,
  file import, a configurable insert-mode escape key, and a sticky save bar
  with an unsaved marker and **Discard changes**. The manifest declares
  `storage` and `options_ui`; `build.mjs` bundles the pages.
  `COMMANDS.md` is the user-facing command reference linked from the page and
  README.
- Tests: `tests/settings.test.ts` (matching, sanitising, merge, validation),
  `tests/style.test.ts`, `tests/badge.test.ts`, the password opt-in in
  `tests/target.test.ts`, and `e2e/editor_settings.local.test.ts` (denied site
  passes keys through, re-enable, sensitive opt-in, badge settings, playground
  and custom CSS).
- `extension/test.js` exposes `tri.settings` and clears settings between e2e
  tests.

Remaining follow-ups: MV2 `browser_action` popup (global and "disable on this
site"), JSON export/import, a GUI keybinding editor, named/multiple custom
themes, CSS-variable theming of the commandline, and per-site sensitive-field
overrides.


### P2. Cross-frame commandline (done)

The search prompt is rendered in the top frame even when the editor is in a
child frame.

1. `src/commandline.ts` routes `openCommandline` by frame: the top frame opens
   locally, a child posts `{__vimceratops: "vimceratops-commandline",
   kind: "open"}` to `window.top` and receives `ack`/`result` back through the
   same `WindowProxy`.
2. Cancel, focus return and selection restoration run in the requesting
   frame; the top frame only owns the visual prompt.
3. A 500 ms ack timeout falls back to a local prompt when the top document has
   no content script (privileged pages).
4. `e2e/editor_commandline_frame.local.test.ts` covers `/` and cancel against
   an offscreen iframe editor.
5. The same channel is the natural carrier for a future `:` ex commandline.

Acceptance met: `/` on an iframe editor opens the top-frame prompt and
searches the editor's frame; top-frame search unchanged; suite green.

### P3. Clipboard, registers and counts

1. Clipboard read for `p`/`P` (with `clipboardRead` permission and a clear
   privacy note), falling back to the unnamed register.
2. Optional named registers (`"a` …) and system clipboard register.
3. Operator counts: `3dw`, `d3w`, `3dd`; repeat counts for motions/edits are
   already supported for simple commands. Keep the parser's count model and
   attach it to the operator motion rather than repeating the operator.
4. Add unit/e2e coverage for counts and clipboard paths; clipboard tests can
   use the test storage shim or skip where the browser permission is absent.

Acceptance: `3j`/`3x` work; `d3w` deletes three words; `p` reads the system
clipboard when permitted; full suite green.

### P4. Tridactyl external extension API (done)

Design: see [`TRIDACTYL_INTERFACE.md`](TRIDACTYL_INTERFACE.md). This replaces
the earlier claim/stand-down proposal for the current feature set.

The API is generic: clients register their manifest IDs in Tridactyl's
`REGISTERED_CLIENTS` allowlist and call the same `sendMessage` envelope.
Vimceratops is the first client. The interface types live in
`src/interop/external_api_types.ts`; a client-facing integration test in
`src/interop/external_api.integration.test.ts` is the usage template.

Implemented on the local Tridactyl fork branch `feature/external-api`
(based on `master`), with the guest side in `src/host.ts`, `src/host_action.ts`
and `src/selection.ts`:

1. The fork exposes a versioned external interface: `ping`, `mode <string>`,
   `unfocus`, `hint`, `bindings` and `runbinding`. It validates `sender.id`
   against the permanent Vimceratops ID, scopes the call to the sender's tab,
   and runs it in the top frame. `js`, `native`, raw `composite` strings and
   `hint -F` are not exposed.
2. `mode` and `unfocus` stay vanilla. The client composes them; every call
   returns post-state (`ok`, `mode`, `editable`, `hintActive`).
3. `f` in `visual`/`visualline` runs Tridactyl hint mode, awaits
   selection/cancel, then restores the source editor, selection direction,
   visual-line state and visual mode. The guest suspends its key/focus/mouse
   handlers while the host owns the keyboard.
4. The guest's `hintRules` setting narrows the default visual `f` per host.
   The host `hint` command accepts only target-selection flags (`-c`/`-C`,
   `-x`, `-f`, `-J`), parses them with `HintConfig`, rejects callbacks, excmds,
   action/open modes, rapid/immediate modes, invisible elements and regex
   filters, then executes the canonical safe flags. An old host's rejection
   falls back to a plain hint.
5. `bindings` returns canonical keys from Tridactyl's `externalmaps` and
   `external<context>maps`; `runbinding` resolves a context and key against the
   user's maps and runs the command. No command text crosses the channel. The
   guest merges the keys after its own overrides, so external exact bindings
   win and normal-mode `f` remains find-char when only `externalvisualmaps.f`
   is set. Cached keys refresh on activation and clear on deactivate/release.
5. Release uses `unfocus` + `mode normal` (after blurring the exact editor and
   the deep active element) and checks `editable` in the response.
6. Tests cover protocol validation, sender rejection, tab scoping, key
   canonicalisation/filtering, external-map precedence and execution, safe
   hint-flag validation and fallback, the hint lifecycle and guest selection
   restore/fallback. A real integration smoke runs both extensions together,
   including a Slack-like toolbar whose visual `f` hints only the formatting
   buttons.

Acceptance: `f` in visual/visualline opens Tridactyl hints; after selection or
cancellation the source editor is focused with the same selection and mode;
keys during hint are not double-handled; `unfocus` + `mode normal` returns
`editable: false`; missing/unpatched Tridactyl fails safely; full suites green.

The guest tries these Tridactyl IDs in order: the local fork
(`tridactyl.vim.fork@bidlingmeyer.dev.xpi`), stable AMO, beta, and beta without
the new-tab page. Temporary Vimceratops loads keep the permanent manifest ID,
so no separate development ID is needed.

#### Deferred: Docs default mode / claim protocol

Not on the current roadmap. Accessibility Docs works, Tridactyl normal/visual
modes work without it, and a claim handshake would not by itself make the DOM
engine work on a canvas editor. The claim protocol also adds persistent,
failure-prone ownership state and a spoofable signal. Revisit only if a
concrete feature needs the guest to own non-editable/canvas keys; even then,
prefer a narrow one-way "guest is active in this editable" message before a
bidirectional claim/release protocol.

### P5. Feature growth and parity extras

Pick by actual use, not completeness:

- dot-repeat (`.`), macros (`q`/`@`), marks (`m`/`` ` ``), `gv`;
- `:` ex command line and a guest command registry;
- more `text.*`-style commands where they make sense in an editor;
- per-site adapters for Gmail compose, Monaco/CodeMirror, etc.;
- selection/visual polish and count display in the badge.

The engine is now free of Tridactyl's size constraints; add features behind
tests, not speculative abstractions.

### P6. Portability / CI / cleanup

1. Add CI (GitHub Actions or equivalent): typecheck, unit tests, and the
   headless e2e suite. The e2e needs Firefox/geckodriver and ~4 minutes; the
   per-file teardown prevents browser leaks.
2. Add a `platform.ts` layer for Chromium: `shadowRoot` vs
   `openOrClosedShadowRoot`, `browser` vs `chrome`, page-realm synthetic
   key dispatch, MV3 service worker/background differences.
3. Final icons/branding are in `extension/icons/`; replace them if the
   project gets a stronger mark.
4. The test hook is compiled out of production and release builds ship no
   source map. `npm run build:dev` produces a map for debugging.
5. Tridactyl cleanup:
   - stop sourcing `contrib/vim-edit.rc` in the daily config;
   - once the standalone extension is the reference, remove the redundant
     POC from the Tridactyl fork (or keep it as historical reference and
     point the plan doc here);
   - keep the small upstream-friendly fixes the plan already identified if
     they are still wanted.

## Verification commands

```sh
cd ~/git/vimceratops
npm run typecheck
npm test
npm run test:e2e
npm run e2e
node tests/smoke.cjs --tridactyl
npm run lint
```

The host side lives in `../tridactyl` on `feature/external-api`. To
rebuild the artifact used by the coexistence smoke:

```sh
cd ~/git/tridactyl
mise exec node@22.23.2 -- corepack yarn build
mise exec node@22.23.2 -- corepack yarn make-zip
npx jest src/interop/external_api.test.ts src/interop/external_api.integration.test.ts --runInBand
npx tsc --project tsconfig.json --noEmit
```

After an e2e run, check for leaked test browsers (should be empty):

```sh
pgrep -af '^/home/matthias/.cache/selenium/geckodriver/'
pgrep -af '^/usr/lib/firefox/firefox --marionette --headless'
```

If you change the editor sandbox sources:

```sh
cd e2e/sandboxes
npm ci
npm run build
```

The sandbox `dist/` bundles are checked in so the normal e2e run needs no
network.

## Open decisions

The permanent ID (`{12592dde-4ffd-491c-bd88-4d144050e12f}`) and display name (Vimceratops) are decided.

Also decided:

- **Docs default mode**: keep Docs accessibility-only. Do not invest in the
  claim/canvas path unless a concrete feature requires guest-owned canvas
  keys.
- **Tridactyl interface**: adopt the narrow host API in
  [`TRIDACTYL_INTERFACE.md`](TRIDACTYL_INTERFACE.md) (`ping`, `mode`,
  `unfocus`, `hint`, `bindings`, `runbinding`). Keep the static insert/input
  Escape unbind; no claim/stand-down protocol.

Open:

1. **Toolbar popup**: add the global + "disable on this site" popup, or keep
   the options page as the only surface.
2. **Commandline UI**: keep the in-page prompt, or build a richer command
   line with completions and `:` commands.
3. **Portability**: Firefox-only for now, or start the Chromium platform
   layer.
4. **POC disposal**: remove `src/lib/vim` from the Tridactyl fork now, or
   keep until a release exists.

## Test-suite notes (for the next agent)

- `tests/` holds the extracted unit tests, the package fixture and the
  16-check production smoke test.
- `e2e/` is the ported Tridactyl suite. It has its own harness:
  - the test build (`VIM_EXTENSION_TEST=1`) opens a harness page with
    `window.tri` and writes config to `browser.storage.local`;
  - every content script applies that config; this is how iframe tests see
    the same maps;
  - `e2e/setup.ts` quits the shared browser after every file; do not remove
    it, or repeated full runs leak headless Firefox processes;
  - the test build adds `"storage"` to the manifest; production does not.
- The POC's Tridactyl vocabulary is translated in `e2e/editor_session.ts`:
  `input → normal`, `editorvisual → visual`, etc.
- The guest publishes `data-vimceratops-field-mode` on the document; the
  top frame mirrors the active child's mode over the status channel.
- Two tests were intentionally adapted from Tridactyl assumptions:
  - the cross-origin frame test now expects the guest to handle the frame
    (the guest runs in all frames), rather than leaving it untouched;
  - the mode-indicator test checks the guest badge rather than Tridactyl's
    status-indicator class.
- Do not submit these tests upstream to Tridactyl; they are the guest's
  local guards, per `AGENTS.md`.

## File map

```
src/vim/             extracted engine and site policies
src/editor_utils.ts  the four element helpers the engine uses
src/state.ts         mode, register, current editor
src/keys.ts          KeyboardEvent → key token
src/keymap.ts        prefix-aware matcher
src/keymaps.ts       normal/visual/line/operator maps
src/target.ts        editable resolution, sensitive-field exclusion, iframes
src/router.ts        command metadata, registers, mode transitions
src/host.ts          optional Tridactyl host client and release sequence
src/host_action.ts   host hint/binding round trip and selection restore
src/hint_rules.ts    hintRules -> safe Tridactyl hint arguments
src/selection.ts     direction-aware editor selection snapshots
src/commandline.ts   / and ? prompt, incl. the iframe-to-top channel
src/ui.ts            badge, transient notices, cross-frame status
src/theme.ts         badge palette + contrast helper
src/options.ts       options page form
src/content.ts       listeners, activation, release, parser loop
src/settings.ts      typed settings, site matching and storage
src/testhook.ts      test-build config plumbing
extension/           manifest, icons, options page, test harness
amo/                 AMO metadata, reviewer notes, screenshots
scripts/             source archive packager
COMMANDS.md          keymap command and motion reference
TRIDACTYL_INTERFACE.md  generic Tridactyl external API design
SOURCE.md            source build instructions for AMO
build.mjs            esbuild + manifest/icon/package copy
tests/               unit tests, package fixture, smoke and screenshots
e2e/                 full ported POC suite, harness, editor sandboxes
contrib/             Tridactyl coexistence rc
publish.md           release/signing checklist
```
