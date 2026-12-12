<p align="center">
  <img src="extension/icons/vimceratops-512.png" alt="Vimceratops logo" width="160">
</p>

# Vimceratops

**Vim editing in any Firefox text field.**

Vimceratops is a standalone Firefox extension that brings a Vim editor layer
to inputs, textareas and rich editable fields. Press `Escape` in a field to
enter normal mode, then use Vim motions, operators, visual selections and
search without leaving the page.

It is a nod to [Tridactyl](https://github.com/tridactyl/tridactyl): Tridactyl is
named after a pterosaur, Vimceratops is a horned dinosaur. Same prehistoric
spirit, different beast.

**Install from [addons.mozilla.org](https://addons.mozilla.org/en-US/firefox/addon/vimceratops).**
Firefox for desktop 142 or newer is required.

## Quick start

1. Click into an editable field. A small mode badge appears in the corner.
2. Press `Escape` to switch from insert mode to normal mode.
3. Use Vim keys: `h`/`j`/`k`/`l`, `w`/`b`, `0`/`^`/`$`, `gg`/`G`, `d`/`c`/`y`,
   text objects, `p`, `u`, and so on.
4. Press `i`, `a`, `o` or `O` to return to insert mode.
5. Press `/` or `?` to search inside the editor; `n` and `N` repeat.
6. In normal mode, a second `Escape` releases the field and returns the
   keyboard to the page or to Tridactyl.

The badge shows the current mode and any pending keys. Optional keycast shows
the keys you press and the action they run. Both are controlled from the
options page.

## Features and limitations

| Feature | Status | Notes |
| --- | --- | --- |
| Insert and normal modes | ✅ Works | Inputs, textareas and `contenteditable` fields. |
| Motions and counts | ✅ Works | `h`/`j`/`k`/`l`, `w`/`b`, `0`/`^`/`$`, `gg`/`G`, `f`/`t`, paragraphs, brackets and counts. |
| Operators and edits | ✅ Works | `d`/`c`/`y`, text objects, `x`, `D`, `dd`, `o`/`O`, `p`/`P`, undo and redo. |
| Visual modes | ✅ Works | Visual and visual-line modes, mouse selections and `Shift`-extended selections. |
| Registers | ✅ Works | Deletes and changes fill the unnamed register; explicit yanks also copy to the system clipboard. |
| Rich editors | ✅ Works | Notion and Jira policies; editors inside iframes and shadow roots. |
| Search | ✅ Works | `/` and `?` open a prompt in the top frame; `n` and `N` repeat. |
| UI and theming | ✅ Works | Mode badge, keycast overlay, mode-coloured ring, custom CSS and per-site settings. |
| CSS hooks | ✅ Works | `data-vimceratops-field-mode` and `--vimceratops-mode-colour` are exposed while editing. |
| Google Docs | ⚠️ Accessibility mode only | The default canvas editor is not supported. |
| Password and payment fields | ⚠️ Opt-in | Excluded by default; enable them on the options page. |
| Platform | ⚠️ Firefox desktop only | Firefox 142 or newer. |
| `:` ex command line, macros, dot-repeat, marks | ❌ Not supported | Planned as future feature work. |
| System clipboard read | ❌ Not supported | The unnamed register is the source of truth for `p`/`P`. |
| Settings sync and import/export | ❌ Not available | Settings are stored locally; there is no sync or import/export UI yet. |

## Running next to Tridactyl

Vimceratops can be installed in the same Firefox profile as Tridactyl. Both
listen for keys in editable fields, so Tridactyl's insert and input `Escape`
binds must be unbound; otherwise Tridactyl blurs the field before Vimceratops
sees the key.

1. Install both add-ons in the same profile.
2. Add the minimum coexistence config to your Tridactyl config. The full
   example is in [contrib/tridactylrc](contrib/tridactylrc).

   ```vim
   unbind --mode=input <Escape>
   unbind --mode=insert <Escape>
   set modeindicatormodes.insert false
   set modeindicatormodes.input false
   ```

   Or source the rc file directly:

   ```vim
   :source /path/to/vimceratops/contrib/tridactylrc
   ```

3. In insert mode, `Escape` enters Vimceratops normal mode. A second `Escape`
   releases the editor and the next key reaches Tridactyl normal mode or the
   page.
4. Keep `<C-o>`, `<S-Escape>` and `<Alt-Escape>` bound as escape hatches.

The Tridactyl unbind is global because Tridactyl's own bindings are global.
If you restrict Vimceratops to specific sites, the unbind is simply inert
elsewhere. To scope the Tridactyl side too, use its per-site `unbindurl`
instead, for example for Google Docs:

```vim
unbindurl docs\.google\.com --mode=insert <Escape>
unbindurl docs\.google\.com --mode=insert <C-[>
unbindurl docs\.google\.com --mode=input <Escape>
unbindurl docs\.google\.com --mode=input <C-[>
```

The two `modeindicatormodes` settings hide Tridactyl's insert/input indicator
so it cannot disagree with the Vimceratops badge. The guest badge is
authoritative while editing.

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
Tridactyl, source [contrib/tridactylrc](contrib/tridactylrc) so its
insert/input `Escape` does not steal the key.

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
  Enter for editors that split blocks with it.
- **Sites** — ordered rules; the first match wins. Use `example.com` for one
  host, `*.example.com` for a domain and its subdomains, or `/regex/` for a
  regular expression. A rule with *Disabled* excludes a site while the
  default stays on. Each rule can also override the open-line newline.
- **Appearance** — show/hide the badge, corner, pending-key suffix, per-mode
  colours, the built-in mode-coloured ring on the focused field, and the
  optional keycast overlay.
- **Playground** — the real Vim layer running in an embedded page. Unsaved
  settings and custom CSS apply live. The playground always runs, regardless
  of the global and per-site switches.
- **Custom CSS (advanced)** — import a `.css` file or paste a stylesheet. It
  is stored locally and injected into enabled pages.
- **Keymaps (advanced)** — JSON overrides merged over the defaults:

  ```json
  {
    "normal": { "<C-d>": "vim.motion half_page_down", "q": "" }
  }
  ```

  Commands are `vim.*`, `mode`, `prompt_search` or `composite`; an empty
  command removes a mapping. See [COMMANDS.md](COMMANDS.md) for the full
  command and motion reference.

The save bar stays visible while you scroll and marks unsaved changes until
you save. **Discard changes** restores the last saved settings without
reloading the page. Each section also has a **Reset section** button.

The **Custom CSS** and **Keymaps** textareas run the real Vimceratops layer.
Click into one and press Escape for normal mode, so you can edit the
configuration with the extension itself. Other inputs on the page keep their
normal keyboard behaviour.

## Theming

### Custom stylesheet

**Settings → Custom CSS (advanced)** accepts a stylesheet from a file or the
paste box. The file is read once with the browser's file picker and stored in
`browser.storage.local`; nothing is uploaded. Re-import it after editing the
file on disk.

The stylesheet is injected into every frame where Vimceratops is enabled. It
is layered after the badge settings, so the structured controls remain the
defaults. The badge uses inline styles, so use `!important` to override
properties it sets:

```css
:root {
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
`.vimceratops-badge-suffix`. The corner gap is `--vimceratops-badge-inset`
(default `2px`) and the line height is `--vimceratops-badge-line-height`
(default `normal`).

The optional keycast overlay has `#vimceratops-keycast`,
`.vimceratops-keycast-keys`, `.vimceratops-keycast-key` and
`.vimceratops-keycast-action`, plus a `data-mode` attribute. Its background and
accent can be themed with `--vimceratops-keycast-bg` and
`--vimceratops-keycast-accent`; the accent defaults to the active mode colour.

`contrib/vimceratops.css` is a ready-to-import example adapted from a
Tridactyl status theme: badge layout and colours, a mode-coloured caret and an
optional label replacement.

### Built-in ring and field hook

**Appearance → Show a mode-coloured ring on the focused field** draws the
focused editor's outline in the active mode colour. Operator and char states
use a dashed outline so a pending key is visible.

While an editor is active, the extension sets
`<html data-vimceratops-field-mode="insert|normal|visual|visualline|operator|char">`
in the document that owns the editor, and publishes the active colour as
`--vimceratops-mode-colour`. A simple custom CSS addition is a matching caret
colour:

```css
html[data-vimceratops-field-mode]
    :is(input, textarea, [contenteditable]:not([contenteditable="false"])):focus {
    caret-color: var(--vimceratops-mode-colour) !important;
}
```

The attribute and colour variable are published while an editor is active,
regardless of whether the built-in ring is on. Content scripts run in every
frame, so an editor inside an iframe publishes the attribute in its own
document.

## Troubleshooting

- **The badge does not appear.** Check that the site is enabled under
  **Settings → Sites** and that the field is not a password or payment field.
  Reload the page after changing site rules. For Google Docs, enable the
  accessibility settings above.
- **`Escape` does nothing in a field.** If Tridactyl is installed, apply
  `contrib/tridactylrc`. If you remapped the insert escape key, use that key
  instead.
- **A site behaves oddly.** Try it in the **Playground**, then disable the
  site in the options page to confirm Vimceratops is involved.
- **Settings are not on another computer.** Settings use local storage and
  are intentionally not synced.

## Privacy

Vimceratops collects and transmits nothing. There is no telemetry, no
analytics and no extension-initiated network access. Site rules, badge
settings and an optional stylesheet are stored locally in the browser. Yanked
text is written to the system clipboard only when you ask for it, and there is
no clipboard read. Password and payment fields are excluded by default.

## Development

Build, test and release instructions live in [DEVELOPMENT.md](DEVELOPMENT.md).
Open work is tracked in [docs/ROADMAP.md](docs/ROADMAP.md); the release
checklist is in [docs/RELEASING.md](docs/RELEASING.md).

For a quick temporary install:

```sh
npm ci
npm run build
npx web-ext run --source-dir build
```

## Attribution

The engine and the Google Docs key recipe are derived from Tridactyl and
Vim-For-Docs, both Apache-2.0. See [NOTICE.md](NOTICE.md) and
[LICENSE](LICENSE).

## License

Vimceratops is licensed under the Apache License, Version 2.0. The icon files
in `extension/icons/` and the listing artwork in `amo/` are original works by
the Vimceratops authors and are licensed under the same terms. See
[LICENSE](LICENSE), [extension/icons/LICENSE](extension/icons/LICENSE) and
[NOTICE.md](NOTICE.md).
