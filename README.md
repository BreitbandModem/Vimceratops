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
- Mouse-selecting text in normal mode enters visual mode automatically, as
  does extending it with Shift+arrows/Home/End/PageUp/PageDown. `d`/`c`/`y`
  and motions then act on that selection; clicking to collapse it returns to
  normal. Insert mode is untouched, so selecting there still replaces text
  normally.
- `u`/redo restore native editor history and leave the cursor at the start
  of the restored range, with no leftover selection.
- The extracted block model: logical lines, `j`/`k`, `0`/`^`/`$`, `w`/`b`,
  `gg`/`G`, `D`, `x`, `dd`, `o`/`O`, visual/visual-line modes, operators and
  text objects. Motions keep the caret ten lines inside the viewport,
  including when the editor scrolls inside a modal.
- Deletes and changes fill the unnamed register like Vim, so `p`/`P` paste
  the removed text. A charwise register inserts at the caret with either key;
  a linewise register goes below with `p` and above with `P`. Explicit yanks
  also copy to the system clipboard; deletes stay register-only.
- The Notion site policy: cross-block `j`/`k` via selection-anchored synthetic
  arrows, unit walks for `{`/`}`/`gg`/`G`, and `dd` via the page's own
  Backspace.
- The Docs/Jira policies and the synthetic-key dispatcher are carried over.
  Docs' accessibility mirror works; its mode label is now mirrored into the
  top frame from the hidden iframe. Default (canvas) Docs is still
  unsupported, as in the POC.
- `/` and `?` open a commandline prompt in the top frame, even when the
  editor is in a hidden or cross-origin iframe; `n`/`N`/`*`/`#` repeat the
  search in the editor's frame. A match that is off-screen is scrolled into
  view. While the prompt is open, page-initiated `element.focus()` calls are
  ignored, so rich editors that re-focus themselves (Jira's ProseMirror, for
  example) cannot steal the keyboard; clicking or tabbing away cancels the
  prompt. A search that such an editor undoes by re-applying its own
  selection is re-asserted for a moment.
- Escape in insert enters normal; a second Escape blurs the editor, so the
  next key is the host/page normal key. This is the coexistence handshake
  with Tridactyl.
- Password boxes and payment-card fields are left alone by default, with an
  explicit opt-in in the options page. Other text inputs, textareas and
  contenteditables are supported.
- Settings: global enable switch, per-site allow/deny rules, sensitive-field
  opt-in, Escape/release and unmapped-key behaviour, badge position and
  per-mode colours, an optional keycast overlay, a custom stylesheet, a live
  playground and advanced keymap overrides. Stored locally; see
  [Settings](#settings).
- The optional keycast overlay echoes the last non-insert keys as keycaps with
  a short action label. It follows the active field and falls back to the badge
  corner when the editor is in a child frame or hidden iframe.
- Exposes `<html data-vimceratops-field-mode="…">` in the frame that owns
  the active editor, and publishes the active mode colour as
  `--vimceratops-mode-colour`. Custom CSS can use these for a caret colour,
  borders, label styling or any other mode-dependent rule. The built-in
  mode-coloured focus ring uses the same hook.

Verified in this repo:

- 275 extracted engine unit tests pass (`npm test`).
- The full POC end-to-end suite is ported and passes (`npm run test:e2e`):
  58 suites / 303 tests, including the ProseMirror, Quill and Slate editor
  sandboxes, iframes, shadow roots, hostile fixtures and the commandline.
- A 16-check Selenium smoke test passes headlessly on the package fixture
  (`npm run e2e`).
- The same checks plus three host-hint checks (19 total) pass with the newest
  Tridactyl artifact installed in the same profile, using the real
  `:unbindurl` coexistence path and the key-only host bindings
  (`npm run e2e:tridactyl`).
- Confirmed working on real Notion (`notion.com`) by the maintainer.

Not done yet:

- Counts repeat simple commands; operator counts are not implemented (the
  POC does not implement them either).
- The unnamed register is the source of truth for `p`/`P`; deletes and
  changes fill it, system clipboard writes happen only on an explicit yank,
  and there is no clipboard read.
- No ex command line (`:`), macros, dot-repeat or marks.
- Default (canvas) Google Docs is unsupported; the accessibility mode is the
  supported path.
- Settings live in `browser.storage.local` and are not synced between
  profiles; there is no import/export UI yet.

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

The Tridactyl unbind is global, because Tridactyl's own bindings are global.
If you restrict Vimceratops to specific sites in its options page, the unbind
is simply inert elsewhere. To scope the Tridactyl side too, use its per-site
`unbindurl` instead, for example for Google Docs:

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

`contrib/tridactylrc` also adds optional host bindings for deterministic
release and Tridactyl hints from the guest's visual modes. The interface is
key-only: Vimceratops discovers the keys in its per-client Tridactyl maps and
runs them by context/key. Command strings never cross the extension boundary.
Tridactyl names those maps `external<context>@<client-id>maps`; the rc uses
Vimceratops's permanent manifest ID
`{12592dde-4ffd-491c-bd88-4d144050e12f}` in every `--mode`. The `release`
binding lives in the reserved `externalhost@<client-id>maps` namespace, which
discovery never requests, so it is not merged into guest keymaps. In visual and
visual-line mode, `f`/`F` run the user's hint binding and the
guest restores the editor, selection and mode when the hint ends. Without the
patched Tridactyl or the rc, those keys are simply unmapped. See
[`TRIDACTYL_INTERFACE.md`](TRIDACTYL_INTERFACE.md). The static unbind above
remains required because Vimceratops owns `Escape` in editable fields.

You can add site-specific Tridactyl bindings that run while Vimceratops owns
the keyboard. The guest fetches the key list when an editor activates, so a
binding such as this applies only in guest visual mode:

```vim
bindurl '^https://app\.slack\.com' --mode=externalvisual@{12592dde-4ffd-491c-bd88-4d144050e12f} f hint -J -c "[data-qa='texty-formatting-button'], .c_texty_button"
```

Normal-mode `f` still performs find-char, because the binding is scoped to
`externalvisual@{…}maps`. Add `externalnormal@{…}maps` or
`externalvisualline@{…}maps` with the same client ID for the other guest
contexts. The earlier shared `externalmaps` and `external<context>maps` are not
read by the current API. Changing these binds while an editor stays focused is
picked up on the next focus or reload.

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

## Settings

Open the options page from `about:addons` → Vimceratops → **Preferences**.
Settings are stored in `browser.storage.local` on this device and apply to
open tabs without a reload.

- **General** — global enable switch, default policy for unmatched sites,
  sensitive-field opt-in, unmapped-key blocking, the open-line newline
  (`o`/`O`), second-Escape release, insert-mode escape key and debug logging.
  The insert escape key is a single key; remapping it lets Escape reach the
  page while editing. The open-line newline defaults to a soft line break
  (Shift+Enter), which never sends a chat message; *New paragraph* sends
  Enter for editors that split blocks with it. In soft mode, an empty soft
  line is provisional: pressing Enter turns it into a real paragraph or
  list-item boundary, so `o` followed by Enter adds the next item without a
  stray blank line.
- **Sites** — ordered rules; the first match wins. Use `example.com` for one
  host, `*.example.com` for a domain and its subdomains, or `/regex/` for a
  regular expression. A rule with *Disabled* excludes a site while the
  default stays on. Each rule can also override the open-line newline.
- **Appearance** — show/hide the badge, corner, pending-key suffix, per-mode
  colours, the built-in mode-coloured ring on the focused field, and an
  optional keycast overlay. The keycast echoes the keys pressed outside insert
  mode with a short action label, and follows the active field (falling back to
  the badge corner when the field is in a hidden iframe). These are the
  no-code defaults.
- **Playground** — the real Vim layer running in an embedded page. Unsaved
  settings and custom CSS apply live. The playground always runs, regardless
  of the global and per-site switches.
- **Custom CSS (advanced)** — import a `.css` file or paste a stylesheet.
  It is stored locally and injected into enabled pages. The active-mode
  attribute and mode-colour variable are always exposed while an editor is
  active, so custom CSS and external user stylesheets can use them.
- **Keymaps (advanced)** — JSON overrides merged over the defaults, with a
  foldable example to start from:

  ```json
  {
    "normal": { "<C-d>": "vim.motion half_page_down", "q": "" }
  }
  ```

  Commands are `vim.*`, `mode`, `prompt_search` or `composite`; an empty
  command removes a mapping. See [COMMANDS.md](COMMANDS.md) for the full
  command and motion reference.

The save bar stays visible while you scroll and marks unsaved changes until
you save; Save is disabled while there is nothing to save. **Discard
changes** restores the last saved settings without reloading the page. Each
section also has a **Reset section** button that restores only that section's
controls, so appearance can be reset without touching general settings; Save
applies the reset.

The **Custom CSS** and **Keymaps** textareas run the real Vimceratops layer.
Click into one and press Escape for normal mode, so you can edit the
configuration with the extension itself. Other inputs on the page keep their
normal keyboard behaviour.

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

## Theming

### Custom stylesheet

**Settings → Custom CSS (advanced)** accepts a stylesheet from a file or the
paste box. The file is read once with the browser's file picker and stored in
`browser.storage.local`; nothing is uploaded, and the extension does not watch
the file. Re-import it after editing the file on disk.

The stylesheet is injected into every frame where Vimceratops is enabled. It is
layered after the badge settings, so the structured controls remain the
defaults and a stylesheet can override them. The badge uses inline styles, so
use `!important` to override properties it sets:

```css
:root {
    /* Gap to the viewport edge and text height. These two are variables, so
       they need no !important. 2px and normal match Tridactyl. */
    --vimceratops-badge-inset: 2px;
    --vimceratops-badge-line-height: normal;
}

#vimceratops-mode.vimceratops-badge {
    font-size: 13px !important;
    border-radius: 5px !important;
}

#vimceratops-mode[data-mode="normal"] {
    background: #313244 !important;
    color: #cdd6f4 !important;
}

#vimceratops-mode .vimceratops-badge-label {
    letter-spacing: .08em !important;
}

/* Optional: hide the badge in insert mode. */
#vimceratops-mode[data-mode="insert"] {
    display: none !important;
}
```

The badge has `#vimceratops-mode`, `.vimceratops-badge`, a per-mode class such
as `.vimceratops-mode-normal`, and `data-mode`. Its text is split into
`.vimceratops-badge-prefix`, `.vimceratops-badge-label` and
`.vimceratops-badge-suffix`, so a theme can restyle or replace the label. The
corner gap is `--vimceratops-badge-inset` (default `2px`, the same distance as
Tridactyl's status indicator) and the line height is
`--vimceratops-badge-line-height` (default `normal`); both are read at paint
time, so setting them on `:root` in custom CSS moves and resizes the badge
without pinning the corner picked in the options.

The optional keycast overlay has `#vimceratops-keycast`,
`.vimceratops-keycast-keys`, `.vimceratops-keycast-key` and
`.vimceratops-keycast-action`, plus a `data-mode` attribute. Its background and
accent can be themed with `--vimceratops-keycast-bg` and
`--vimceratops-keycast-accent`; the accent defaults to the active mode colour.

The badge hides while the pointer is over it. It keeps pointer events for its
own rectangle so the hover also works over iframes; clicks on that rectangle do
not reach the page.

### Built-in ring

**Appearance → Show a mode-coloured ring on the focused field** draws the
focused editor's outline in the active mode colour. It is on by default.
Operator and char states use a dashed outline so a pending key is visible. The
ring is independent of custom CSS and uses the same per-mode colours as the
badge.

### Field hook

While an editor is active, the extension sets
`<html data-vimceratops-field-mode="insert|normal|visual|visualline|operator|char">`
in the document that owns the editor. The value follows the guest mode and
matches the badge's `data-mode`. The attribute is removed on release, when
focus moves to a page control, and when the browser window loses focus.
Content scripts run in every frame, so an editor inside an iframe publishes
the attribute in its own document.

The active badge colour is published as `--vimceratops-mode-colour`. A simple
custom CSS addition is a matching caret colour:

```css
html[data-vimceratops-field-mode]
    :is(input, textarea, [contenteditable]:not([contenteditable="false"])):focus {
    caret-color: var(--vimceratops-mode-colour) !important;
}
```

The attribute and colour variable are always published while an editor is
active, regardless of whether the built-in ring is on. Custom CSS and external
user stylesheets can rely on them.

`contrib/vimceratops.css` is a ready-to-import example adapted from a
Tridactyl status theme: badge layout and colours, a mode-coloured caret and an
optional label replacement.

Tridactyl's own `data-tridactyl-field-mode` is not used; the fork's editor
and this standalone extension can therefore run side by side without
fighting over the attribute.

### Playground

The options page embeds the real content script in `playground.html`. It is a
separate extension page in an iframe, so its editor, badge, commandline and
stylesheet cannot touch the settings form. Unsaved form values are sent to it
in memory; the embedded playground applies them without writing storage. The
playground runs even when the global switch and site rules would deny a normal
page.

## Tests

```sh
npm test          # 275 extracted engine unit tests (jsdom)
npm run test:e2e  # full 58-suite / 303-test POC end-to-end suite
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
src/settings.ts      typed settings, site matching and storage
src/theme.ts         badge palette and text-contrast helper
src/options.ts       options page form
src/content.ts       listeners, activation, release, parser loop
src/host.ts          optional Tridactyl transport, discovery and release
src/host_action.ts   host-action suspend/run/restore lifecycle
src/selection.ts     direction-aware selection snapshot/restore
src/testhook.ts      test-build config plumbing (no production behaviour)
COMMANDS.md          keymap command and motion reference
TRIDACTYL_INTERFACE.md  key-only Tridactyl host API
build.mjs            esbuild bundle + manifest/icon copy
extension/           manifest, icons, options page and test harness
amo/                 listing metadata, reviewer notes and screenshots
scripts/             source archive packager
SOURCE.md            reviewer build instructions (also inside the source zip)
tests/               unit tests, package fixture and smoke tests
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
