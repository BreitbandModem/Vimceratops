# Vimceratops

**Vim editing in any text field.**

Vimceratops is a standalone Firefox extension that puts Tridactyl's opt-in
Vim editor layer into its own add-on. The engine is extracted from the
`feature/vim-edit` POC; the guest host layer (key normalisation, keymaps,
router, target resolution, commandline, mode badge, manifest) is new.

The name is a nod to Tridactyl: Tridactyl is named after a pterosaur,
Vimceratops is a horned dinosaur. Same prehistoric spirit, different beast.

The engine, its site policies, its unit tests and the full POC end-to-end
suite now live here. The guest also has a commandline search prompt and a
cross-frame status channel, so a label appears in the top frame even when the
editor is in a hidden or cross-origin iframe.

## Status

Working:

- Insert/normal modes in inputs, textareas and contenteditables.
- The extracted block model: logical lines, `j`/`k`, `0`/`^`/`$`, `w`/`b`,
  `gg`/`G`, `D`, `x`, `dd`, `o`/`O`, visual/visual-line modes, operators and
  text objects.
- The Notion site policy: cross-block `j`/`k` via selection-anchored synthetic
  arrows, unit walks for `{`/`}`/`gg`/`G`, and `dd` via the page's own
  Backspace.
- The Docs/Jira policies and the synthetic-key dispatcher are carried over.
  Docs' accessibility mirror works; its mode label is now mirrored into the
  top frame from the hidden iframe. Default (canvas) Docs is still
  unsupported, as in the POC.
- `/` and `?` open a commandline prompt in the top frame, even when the
  editor is in a hidden or cross-origin iframe; `n`/`N`/`*`/`#` repeat the
  search in the editor's frame.
- Escape in insert enters normal; a second Escape blurs the editor, so the
  next key is the host/page normal key. This is the coexistence handshake
  with Tridactyl.
- Password boxes and payment-card fields are left alone by default. Other
  text inputs, textareas and contenteditables are supported.
- Publishes `<html data-vimceratops-field-mode="…">` in the frame that owns
  the active editor, so a user theme can draw a mode-coloured focus ring.

Verified in this repo:

- 181 extracted engine unit tests pass (`npm test`).
- The full POC end-to-end suite is ported and passes (`npm run test:e2e`):
  55 suites / 277 tests, including the ProseMirror, Quill and Slate editor
  sandboxes, iframes, shadow roots, hostile fixtures and the commandline.
- A 16-check Selenium smoke test passes headlessly on the package fixture
  (`npm run e2e`).
- The same 16 checks pass with the newest Tridactyl artifact installed in
  the same profile, using the real `:unbindurl` coexistence path
  (`npm run e2e:tridactyl`).
- Confirmed working on real Notion (`notion.com`) by the maintainer.

Not done yet:

- No options page, config storage, per-site enable/disable, or blacklist.
  The manifest matches `<all_urls>` and activates in every editable.
- Counts repeat simple commands; operator counts are not implemented (the
  POC does not implement them either).
- The unnamed register is the source of truth for `p`/`P`; system clipboard
  writes are best-effort and there is no clipboard read.
- No ex command line (`:`), macros, dot-repeat or marks.
- Default (canvas) Google Docs is unsupported; the accessibility mode is the
  supported path.
- Password and payment fields are excluded by default; there is no opt-in
  setting for them yet.

## Build and run

```sh
npm ci
npm run build
npx web-ext run --source-dir build
```

Or load `build/manifest.json` temporarily via
`about:debugging#/runtime/this-firefox`. `npm run build:dev` keeps a source map
for debugging; `npm run watch` rebuilds on change.

## Running next to Tridactyl

Vimceratops can be installed in the same Firefox profile as Tridactyl. Both
listen for keys in editable fields, so Tridactyl's insert and input `Escape`
binds must be unbound; otherwise Tridactyl blurs the field before Vimceratops
sees the key.

1. Install both add-ons in the same profile.
2. Apply the coexistence snippet, either by sourcing it or by pasting its
   `unbind` lines into your Tridactyl config:

   ```vim
   :source /path/to/vimceratops/contrib/tridactylrc
   ```

3. In insert mode, `Escape` enters Vimceratops normal mode. A second `Escape`
   releases the editor and the next key reaches Tridactyl normal mode or the
   page.
4. Keep `<C-o>`, `<S-Escape>` and `<Alt-Escape>` bound as escape hatches.

The snippet is global because Vimceratops currently activates in every editable
field. To use it only on specific sites, use Tridactyl's per-site `unbindurl`
instead, for example for Google Docs:

```vim
unbindurl docs\.google\.com --mode=insert <Escape>
unbindurl docs\.google\.com --mode=insert <C-[>
unbindurl docs\.google\.com --mode=input <Escape>
unbindurl docs\.google\.com --mode=input <C-[>
```

`contrib/tridactylrc` also hides Tridactyl's insert/input mode indicator so it
cannot disagree with the Vimceratops badge. The guest badge (bottom right) is
authoritative while editing. `npm run e2e:tridactyl` runs the smoke test with a
Tridactyl artifact installed.

## Google Docs (accessibility mode)

Google Docs' default canvas editor is not supported. Vimceratops works in
Docs' accessibility editor, which must be enabled first.

1. Open a document on `docs.google.com`.
2. Open **Tools → Accessibility settings**.
3. Turn on **screen reader support** and **braille support**.
4. Close the dialog and reload the document.
5. Click into the document body. The Vimceratops badge should appear, and
   `Escape` should switch from insert to normal mode.

You do not need to run a screen reader for this. If the badge does not appear,
check that both settings are still on and reload the document. If you also use
Tridactyl, source `contrib/tridactylrc` so its insert/input `Escape` does not
steal the key.

## Release packaging

The extension package is built with:

```sh
npm run package:release   # build/ + artifacts/vimceratops-<version>.zip
npm run lint              # web-ext lint
npm run package:source    # AMO source archive (refuses a dirty tree)
```

`npm run package:source` writes
`artifacts/vimceratops-<version>-source.zip` with `SOURCE.md`, the lockfile and
the exact build instructions AMO reviewers need. `npm run amo:screenshots`
regenerates the listing screenshots from `amo/screenshot.html`. The AMO
metadata and reviewer notes live in `amo/`; the full signing checklist is in
`publish.md`.

## Theme hook

While an editor is active, the extension sets
`<html data-vimceratops-field-mode="insert|normal|visual|visualline|operator|char">`
in the document that owns the editor. The value follows the guest mode and
matches the badge's `data-mode`. The attribute is removed on release, when
focus moves to a page control, and when the browser window loses focus.
Content scripts run in every frame, so an editor inside an iframe publishes
the attribute in its own document.

The extension does not draw the ring itself. A theme can style it, for
example:

```css
html[data-vimceratops-field-mode]
    :is(input, textarea, [contenteditable]:not([contenteditable="false"])):focus {
    box-shadow: inset 0 0 0 2px var(--your-mode-colour) !important;
    caret-color: var(--your-mode-colour) !important;
}

html[data-vimceratops-field-mode="normal"] {
    --your-mode-colour: #1e66f5;
}
```

Tridactyl's own `data-tridactyl-field-mode` is not used; the fork's editor
and this standalone extension can therefore run side by side without
fighting over the attribute.

## Tests

```sh
npm test          # 181 extracted engine unit tests (jsdom)
npm run test:e2e  # full 55-suite / 277-test POC end-to-end suite
npm run e2e       # 16-check package smoke test
npm run e2e:tridactyl   # the same smoke with a Tridactyl artifact installed
```

`npm run test:e2e` builds a test-only extension (a harness page plus a
storage-backed config shim), zips it to `artifacts-test/`, and runs Selenium
with a shared browser per file. The sandbox bundles are checked in under
`e2e/sandboxes/dist`; run `npm ci && npm run build` inside
`e2e/sandboxes/` if you change their sources.

`HEADED=1` watches either suite. The smoke test installs the production zip
in a fresh headless profile, serves `tests/fixture.html`, and drives real
WebDriver keys.

## Layout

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
src/content.ts       listeners, activation, release, parser loop
src/testhook.ts      test-build config plumbing (no production behaviour)
build.mjs            esbuild bundle + manifest/icon copy
extension/           production manifest, icons and test harness
amo/                 listing metadata, reviewer notes and screenshots
scripts/             source archive packager
SOURCE.md            reviewer build instructions (also inside the source zip)
tests/               unit tests, package fixture and 16-check smoke test
e2e/                 full ported POC suite, harness and editor sandboxes
contrib/             Tridactyl coexistence rc
```

## Attribution

The engine and the Docs key recipe are derived from Tridactyl and
Vim-For-Docs, both Apache-2.0. See `NOTICE.md` and `LICENSE`.

## License

Vimceratops is licensed under the Apache License, Version 2.0. The icon files
in `extension/icons/` and the listing artwork in `amo/` are original works by
the Vimceratops authors and are licensed under the same terms. See `LICENSE`,
`extension/icons/LICENSE` and `NOTICE.md`.
