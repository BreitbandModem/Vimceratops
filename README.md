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
- `/` and `?` open an in-page commandline prompt; `n`/`N`/`*`/`#` repeat the
  search.
- Escape in insert enters normal; a second Escape blurs the editor, so the
  next key is the host/page normal key. This is the coexistence handshake
  with Tridactyl.
- Publishes `<html data-vimceratops-field-mode="…">` in the frame that owns
  the active editor, so a user theme can draw a mode-coloured focus ring.

Verified in this repo:

- 168 extracted engine unit tests pass (`npm test`).
- The full POC end-to-end suite is ported and passes (`npm run test:e2e`):
  54 suites / 274 tests, including the ProseMirror, Quill and Slate editor
  sandboxes, iframes, shadow roots, hostile fixtures and the commandline.
- A 15-check Selenium smoke test passes headlessly on the package fixture
  (`npm run e2e`).
- The same 15 checks pass with the newest Tridactyl artifact installed in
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
- No icons or AMO packaging yet. The name is Vimceratops and the
  permanent AMO ID is set (`{12592dde-4ffd-491c-bd88-4d144050e12f}`); icons and the AMO listing remain.

## Build and run

```sh
npm install
npm run build
npx web-ext run --source-dir build
```

Or load `build/manifest.json` temporarily via
`about:debugging#/runtime/this-firefox`.

To run next to Tridactyl, load the add-on in the same Firefox profile and
apply the coexistence snippet in `contrib/tridactylrc` (or source it):

```vim
:source /home/matthias/git/vimceratops/contrib/tridactylrc
```

The guest owns Escape in insert mode. Tridactyl's insert/input
`<Escape>`/`<C-[>` must be unbound or Tridactyl will unfocus before the guest
sees the key. Keep `<C-o>`, `<S-Escape>` and `<Alt-Escape>` bound as escape
hatches.

**Remove (or stop sourcing) the old `contrib/vim-edit.rc` POC bindings**
before using this extension. The old rc binds `inputmaps` (h/j/k/l, `dd`,
the operators) inside Tridactyl; with the standalone engine active those
would become a second vim engine and act twice. Tridactyl should be stock
insert/pass-through plus the unbind snippet.

`contrib/tridactylrc` hides Tridactyl's insert/input mode indicator so it
cannot disagree with the guest badge; normal/hint/visual indicators still
show. The guest badge (bottom right) is authoritative while editing. A
second Escape releases the editor and the next key reaches Tridactyl normal.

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
npm test          # 168 extracted engine unit tests (jsdom)
npm run test:e2e  # full 54-suite / 274-test POC end-to-end suite
npm run e2e       # 15-check package smoke test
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
src/target.ts        editor resolution for inputs/contenteditables/Notion
src/router.ts        command metadata, registers, mode transitions
src/commandline.ts   in-page / and ? prompt
src/ui.ts            mode badge and cross-frame status channel
src/content.ts       listeners, activation, release, parser loop
src/testhook.ts      test-build config plumbing (no production behaviour)
build.mjs            esbuild bundle + manifest copy
extension/           production manifest; test harness for the test build
tests/               unit tests, package fixture and 15-check smoke test
e2e/                 full ported POC suite, harness and editor sandboxes
contrib/             Tridactyl coexistence rc
```

## Attribution

The engine and the Docs key recipe are derived from Tridactyl and
Vim-For-Docs, both Apache-2.0. See `NOTICE.md` and `LICENSE`.
