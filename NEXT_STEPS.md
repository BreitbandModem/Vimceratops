# Next steps — Vimceratops

Snapshot: 2026-12-06. This is the handover/roadmap for the standalone Vim
editor extension at `~/git/vimceratops`.

The extraction is complete enough to use daily on Notion, and Docs' hidden
accessibility editor works with the mode label now mirrored into the top
frame. The full POC test suite is ported and green. This document records
what is done, what is known to be missing, and the order I would tackle it in.

The release checklist lives separately in `publish.md`; treat that as the
source of truth for AMO signing and the permanent extension ID.

## Current state

Verified in the repo:

- TypeScript clean (`npm run typecheck`).
- **181/181** unit tests (`npm test`).
- **55/55 e2e suites, 277/277 tests** (`npm run test:e2e`), including the
  real ProseMirror/Quill/Slate sandboxes, iframes, shadow roots, hostile
  fixtures, yanks and the commandline.
- **16/16** package smoke checks (`npm run e2e`).
- **16/16** coexistence smoke checks with the newest Tridactyl artifact
  installed and its insert/input `<Escape>` unbound
  (`node tests/smoke.cjs --tridactyl`).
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
- Coexistence: guest owns Escape in insert, second Escape blurs, next key
  reaches Tridactyl/page normal. `contrib/tridactylrc` has the unbind.

Known limitations and accepted trade-offs:

- No settings/options page. The extension matches `<all_urls>`, activates in
  every editable field, and has no per-site disable.
- The commandline prompt is created in the top frame. A child frame asks
  over postMessage; the top frame renders the prompt and sends the query
  back to the requesting frame. If the top document has no content script
  (a privileged page), the child falls back to a local prompt after 500 ms.
- Counts only repeat simple commands; operator counts are not implemented
  (the POC did not implement them either).
- The unnamed register is the source of truth for `p`/`P`; system clipboard
  read is missing, clipboard write is best-effort.
- No `:` ex command line, macros, dot-repeat, or marks.
- Default (canvas) Google Docs is unsupported.
- The recommended rc hides Tridactyl's insert/input indicator so it cannot
  disagree with the guest badge. The static global Escape unbind remains; a
  claim/stand-down protocol would remove it.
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

### P1. Settings and per-site control

Current behaviour is global-on-every-editable, which is too broad for a
general-purpose add-on and for password/payment fields.

**Scope decisions:** allow-by-default with a deny list (not opt-in per site);
`browser.storage.local` (site lists are often per-machine, and export/import
JSON covers portability); options page first, toolbar popup in a second step.

**Settings schema** (`src/settings.ts`, all fields optional in storage so new
defaults reach existing users):

| Key | Type | Default | Purpose |
| --- | --- | --- | --- |
| `enabled` | boolean | `true` | Global kill switch. |
| `defaultEnabled` | boolean | `true` | Policy for sites with no matching rule. |
| `sites` | `{ pattern: string; enabled: boolean }[]` | `[]` | First match wins. A pattern starting with `/` is a regex; anything else is a host or `*.host` suffix match. |
| `includeSensitiveFields` | boolean | `false` | Opt in to password/payment/autocomplete-hinted fields. |
| `blockUnmapped` | boolean | `true` | Existing POC setting: swallow unmapped editing keys in normal mode. |
| `escapeReleases` | boolean | `true` | Second Escape in normal blurs the editor back to the page/Tridactyl. |
| `badgeEnabled` | boolean | `true` | Show the mode badge. |
| `badgePosition` | `"bottom-right" \| "bottom-left" \| "top-right" \| "top-left"` | `"bottom-right"` | Badge corner. |
| `badgeColours` | `Partial<Record<Mode, string>>` | current palette | Per-mode background colour; text colour auto-contrasted. |
| `badgeShowSuffix` | boolean | `true` | Show pending keys/counts in the badge. |
| `fieldModeAttribute` | boolean | `true` | Publish `data-vimceratops-field-mode` for theme focus rings. |
| `debug` | boolean | `false` | `console.info` activation/release logs. |
| `keymaps` | `Partial<Record<Mode, Record<string, string>>>` | `{}` | Advanced overrides merged over the defaults; empty command removes a mapping. |

Deferred to later passes: `clipboardRead` (belongs to P3), a GUI keybinding
editor, commandline/badge CSS-variable theming, per-site sensitive-field
overrides.

**Implementation order:**

1. `src/settings.ts`: defaults, typed schema, `isEnabledFor(host)`,
   `applyStored()` (merges only present keys, so defaults and test overrides
   survive), `loadSettings()`, `saveSettings()`, storage `onChanged`
   subscription, and a `settingsReady` promise. Keep all pure matching in
   exported functions for unit tests.
2. Gate activation: `content.ts` waits for `settingsReady` before `boot()`
   and checks `isEnabledFor(location.hostname)` in `activate()`; commands and
   `getCurrentEditor()` return null on a denied site so no listener can edit.
   `target.ts` consults `includeSensitiveFields` in `isSensitiveInput`.
3. `ui.ts`: read badge settings at paint time; map `badgePosition` to
   `left/right/top/bottom`; per-mode colours; skip the badge and/or the field
   attribute when disabled.
4. `keymaps.ts`: apply `keymaps` overrides after the defaults and on storage
   changes; validate keys with `tokenizeMapKey` and commands with a small
   whitelist (`vim.*`, `mode`, `composite`, `prompt_search`).
5. New `extension/options.html` + `src/options.ts`: General, Sites, Badge and
   Advanced (JSON keymaps, export/import/reset). Write through
   `saveSettings`; show validation errors inline.
6. Manifest/build: add `"storage"` to `permissions` and `options_ui` to
   `extension/manifest.json`; teach `build.mjs` to bundle `options.ts` and
   copy the page. The test build already adds `storage`.
7. Toolbar toggle (second step): MV2 `browser_action` popup with global
   enable/disable and "disable on this site", talking to the content script
   through a small `runtime` message. No background page is needed for a
   popup-only toggle.
8. Tests:
   - unit: includes/denies by host, `*.host` and regex rules, first-match
     order, defaults merge, invalid stored values ignored;
   - e2e: denied site never activates and does not swallow keys; enabling the
     site restores editing; password field ignored by default and active with
     the opt-in; badge colour/position setting reaches the top frame; settings
     survive a reload. Extend `extension/test.js` so `clear("config")` also
     removes the settings key and tests can write settings through `tri`.

Files: `extension/manifest.json`, new `extension/options.html`,
`src/options.ts`, `src/settings.ts`, `src/content.ts`, `src/target.ts`,
`src/ui.ts`, `src/keymaps.ts`, `build.mjs`, `tests/settings.test.ts`,
`e2e/editor_settings.local.test.ts`.

Acceptance: a user can disable the extension on a site without disabling the
browser add-on; settings survive restart; password fields stay off unless
opted in; badge styling comes from settings; full suite green.

**Open choices for the first pass:** include the keybinding overrides in the
options UI or ship them as advanced JSON only; use `storage.local` or
`storage.sync`; add the toolbar popup now or after the options page.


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

### P4. Docs default mode / Tridactyl claim protocol (optional, larger)

Only needed if you want default (canvas) Docs or a cleaner coexistence.

1. Prototype the Tridactyl handshake from the plan: guest announces claim /
   release via a small DOM event or attribute, Tridactyl switches to its
   ignore/guest state and optionally shows the guest label.
2. With Tridactyl stood down, the guest can own keys on non-editable/canvas
   surfaces and use the synthetic-key channel for Docs default mode.
3. Keep the current blur-release path as the fallback when no handshake is
   available.
4. Add a Tridactyl-side test and a guest-side test; keep the interface
   versioned and document the spoofing/trust model.
5. Once the handshake is reliable, remove the global insert/input Escape
   unbind from the recommended setup (or make it a per-site fallback).

Acceptance: a canvas Docs spike moves the caret without corrupting the
document; Tridactyl's status ring matches the guest; the static unbind is no
longer required.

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

1. **Default policy**: global on with a deny list (current), or opt-in per
   site? The current code is global on; a deny list is the smaller next step.
2. **Password/payment fields**: excluded by default. Decide whether to add an
   explicit opt-in setting later.
3. **Commandline UI**: keep the in-page prompt, or build a richer command
   line with completions and `:` commands.
4. **Docs default mode**: invest in the claim protocol/canvas path, or keep
   Docs accessibility-only.
5. **Tridactyl interface**: adopt the claim/stand-down protocol, keep the
   static unbind, or make the unbind per-site.
6. **Portability**: Firefox-only for now, or start the Chromium platform
   layer after the settings work.
7. **POC disposal**: remove `src/lib/vim` from the Tridactyl fork now, or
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
src/commandline.ts   / and ? prompt, incl. the iframe-to-top channel
src/ui.ts            badge + cross-frame status
src/content.ts       listeners, activation, release, parser loop
src/settings.ts      small host settings
src/testhook.ts      test-build config plumbing
extension/           manifest, icons, test harness page
amo/                 AMO metadata, reviewer notes, screenshots
scripts/             source archive packager
SOURCE.md            source build instructions for AMO
build.mjs            esbuild + manifest/icon/package copy
tests/               unit tests, package fixture, smoke and screenshots
e2e/                 full ported POC suite, harness, editor sandboxes
contrib/             Tridactyl coexistence rc
publish.md           release/signing checklist
```
