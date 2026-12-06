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
- **180/180** unit tests (`npm test`).
- **54/54 e2e suites, 275/275 tests** (`npm run test:e2e`), including the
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
- `/` and `?` open an in-page commandline prompt.
- Cross-frame mode status: a top-frame badge for editors in iframes,
  including cross-origin frames.
- Coexistence: guest owns Escape in insert, second Escape blurs, next key
  reaches Tridactyl/page normal. `contrib/tridactylrc` has the unbind.

Known limitations and accepted trade-offs:

- No settings/options page. The extension matches `<all_urls>`, activates in
  every editable field, and has no per-site disable.
- The commandline prompt is created in the frame that owns the editor. It is
  visible and tested in the top frame; for Docs/iframe editors it would be
  created in the (often hidden) child frame. This is a concrete bug to fix
  under "Cross-frame commandline".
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

1. Add `browser.storage.sync` (or local) settings:
   - global enabled/disabled,
   - per-site allow/deny list (match style: host or regex; reuse the URL
     matching idea from the POC, but keep it guest-owned),
   - an opt-in for password/payment fields (they are excluded by default now).
2. Add an options page and a toolbar toggle. The badge already shows active
   state; a toolbar action should toggle global enable.
3. Gate activation in `src/content.ts`/`src/target.ts` on the settings; no
   key listeners should act on denied sites.
4. Add tests: denied site does not activate; toggle persists; re-enabling
   restores; a password/payment opt-in, if added.
5. Add `"storage"` to the production manifest when the settings need it; the
   test build currently adds it only for the e2e shim.

Files: `extension/manifest.json`, new `options.*`, `src/content.ts`,
`src/target.ts`, `src/settings.ts`, `build.mjs`, `e2e/`.

Acceptance: a user can disable the extension on a site without disabling the
browser add-on; settings survive restart; full suite green.

### P2. Cross-frame commandline (Docs / iframe editors)

The search prompt must appear in the top frame when the active editor is in
a child frame. The cross-frame status channel already exists; reuse it.

1. Generalize `src/commandline.ts` / `src/ui.ts`:
   - child frame requests "open commandline in top" with a message,
   - top frame opens the prompt, collects the query, and sends it back to
     the requesting frame (or runs the search through the originating frame),
   - handle cancel, focus return, and selection restoration in the editor's
     frame.
2. Route `prompt_search` in a child frame through that channel. Keep the
   local path for top-frame editors.
3. Add an e2e fixture with a hidden iframe editor; assert `/` opens the
   top-frame prompt and selects the match in the hidden editor. This is the
   closest local stand-in for Docs.
4. Consider the same channel for a future `:` ex commandline.

Acceptance: `/` while editing Docs accessibility mode shows a visible prompt
in the page and searches the hidden editor; top-frame search unchanged;
full suite green.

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
src/commandline.ts   / and ? prompt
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
