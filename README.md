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

To change badge colours, keycast, per-site rules, custom CSS or keymaps, open
the options page from `about:addons` → Vimceratops → **Preferences**. Settings
are stored locally and apply to open tabs without a reload. See
[COMMANDS.md](COMMANDS.md) for the full keymap command and motion reference.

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

## Theming

The **Appearance** settings cover the common cases: badge visibility, corner
and per-mode colours, the mode-coloured focus ring and the optional keycast
overlay.

For everything else, import a stylesheet from the options page
(`about:addons` → Vimceratops → **Preferences** → **Custom CSS (advanced)**).
The sheet is stored locally, injected into every enabled frame, and layered
after the built-in appearance settings.
The badge uses inline styles, so custom rules usually need `!important`.

A stylesheet can change:

- the badge layout, mode colours and label text;
- the keycast overlay's background, accent and layout;
- the caret and other field styling through
  `html[data-vimceratops-field-mode]` and `--vimceratops-mode-colour`;
- the badge position and text height with `--vimceratops-badge-inset` and
  `--vimceratops-badge-line-height`.

A minimal override looks like this:

```css
#vimceratops-mode[data-mode="normal"] {
    background: #313244 !important;
    color: #cdd6f4 !important;
}
```

Start from [contrib/vimceratops.css](contrib/vimceratops.css) for a
ready-to-import example.
Its inline comments document the badge, keycast and field-hook selectors and
variables, including a mode-coloured caret and an optional label replacement.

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
