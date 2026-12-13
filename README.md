<p align="center">
  <img src="extension/icons/vimceratops-512.png" alt="Vimceratops logo" width="120">
</p>

https://github.com/user-attachments/assets/0eebb632-e556-4aaf-9dae-e11374494c8f

# Vimceratops

**Vim editing in any Firefox text field.**

Vimceratops is a standalone Firefox extension that brings a Vim editor layer to inputs, textareas and rich editable fields.  
Press `Escape` in a field to enter normal mode, then use Vim motions, operators, visual selections and search.

The extension is inspired by [Tridactyl ↓](#running-next-to-tridactyl), and can be integrated seamlessly with it.  
It has the same prehistoric spirit, but is a different beast.

The implementation is ongoing and far from "vim-complete".  
It is based on best effort, and opinionated in parts.  
Your mileage may vary - expect inconsistencies across different sites.  
Feel free to submit issues or pull requests (although I can't promise anything).

## Quick start

**Install from [addons.mozilla.org](https://addons.mozilla.org/en-US/firefox/addon/vimceratops)**

1. Click into an editable field. A small mode badge appears in the corner.
2. Press `Escape` to switch from insert mode to normal mode.
3. Use Vim keys: `h`/`j`/`k`/`l`, `w`/`b`, `0`/`^`/`$`, `gg`/`G`, `d`/`c`/`y`,
   text objects, `p`, `u`, and so on.
4. Press `i`, `a`, `o` or `O` to return to insert mode.
5. Press `/` or `?` to search inside the editor; `n` and `N` repeat.
6. In normal mode, a second `Escape` releases the field and returns the
   keyboard to the page or to Tridactyl.

To change behaviour, styling, per-site rules, custom keymaps or CSS, open the options page:  
`about:addons` → Vimceratops → Preferences (`…` menu)  

See [COMMANDS.md](COMMANDS.md) for the full keymap command and motion reference.

## Features and limitations

| Feature | Status | Notes |
| --- | --- | --- |
| Insert and normal modes | ✅ Works | Inputs, textareas and `contenteditable` fields. |
| Motions and counts | ✅ Works | `h`/`j`/`k`/`l`, `w`/`b`, `0`/`^`/`$`, `gg`/`G`, `f`/`t`, paragraphs, brackets and counts. |
| Operators and edits | ✅ Works | `d`/`c`/`y`, text objects, `x`, `D`, `dd`, `o`/`O`, `p`/`P`, undo and redo. |
| Visual modes | ✅ Works | Visual and visual-line modes, mouse selections and `Shift`-extended selections. |
| Registers | ✅ Works | Deletes and changes fill the unnamed register; explicit yanks also copy to the system clipboard. |
| Search | ✅ Works | `/` and `?` open a prompt in the top frame; `n` and `N` repeat. |
| UI and theming | ✅ Works | Mode badge, keycast overlay, mode-coloured ring, custom CSS and per-site settings. |
| Rich editors | ❔ Best effort | Special support for Notion and Jira, editors inside iframes and shadow roots. |
| Google Docs | ⚠️ Accessibility mode only | The default canvas editor is not supported. |
| Platform | ⚠️ Firefox desktop only | Firefox 142 or newer. |
| `:` ex command line, macros, dot-repeat, marks | ❌ Not supported | Planned as future feature work. |
| System clipboard read | ❌ Not supported | The unnamed register is the source of truth for `p`/`P`. |
| Settings sync and import/export | ❌ Not available | Settings are stored locally; there is no sync or import/export UI yet. |

## Running next to Tridactyl

Vimceratops is explicitly designed to complement [Tridactyl](https://github.com/tridactyl/tridactyl) to extend keyboard control to textareas.  
They can be installed alongside each other in Firefox, but need a small config change to not conflict.  
(Both intercept some keys in editable fields.)  

Recommendation: disable the `Escape` binding in Tridactyl.  
Alternatively: remap the Insert-mode escape key in the Vimceratops settings.  

**Quickstart**:

1. Install both add-ons in the same profile.
2. Add the minimum coexistence config to your Tridactyl config. The full
   example is in [contrib/tridactylrc](contrib/tridactylrc).

   ```vim
   unbind --mode=input <Escape>
   unbind --mode=insert <Escape>
   set modeindicatormodes.insert false
   set modeindicatormodes.input false
   ```

3. In insert mode, `Escape` enters Vimceratops normal mode. A second `Escape`
   releases the editor and gets you back to Tridactyl normal mode.  
4. Keep `<C-o>`, `<S-Escape>` or `<Alt-Escape>` bound as escape hatches.

The two `modeindicatormodes` settings hide Tridactyl's insert/input indicator to make room for the Vimceratops insert/normal/visual badge.

## Google Docs (accessibility mode)

Vimceratops will only work properly on Google Docs with the accesibility settings enabled:

1. Open a document on `docs.google.com`.
2. Open **Tools → Accessibility settings**.
3. Turn on **screen reader support** and **braille support**.
4. Close the dialog and reload the document.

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

- the badge layout, mode colours and label text
- the keycast overlay's background, accent and layout
- the caret and other field styling through
- the badge position and text height with

A minimal override looks like this:

```css
#vimceratops-mode[data-mode="normal"] {
    background: #313244 !important;
    color: #cdd6f4 !important;
}
```

Start from [contrib/vimceratops.css](contrib/vimceratops.css) for a
ready-to-import example.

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
text is written to the system clipboard, and there is
no clipboard read. Password and payment fields are excluded by default.

## Development

Build, test and release instructions live in [DEVELOPMENT.md](DEVELOPMENT.md).

Open work is tracked in [docs/ROADMAP.md](docs/ROADMAP.md); the ordered
engineering plan is in
[docs/IMPLEMENTATION_PLAN.md](docs/IMPLEMENTATION_PLAN.md).

The release checklist is in [docs/RELEASING.md](docs/RELEASING.md).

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
and the listing artwork are original works by the Vimceratops authors and are licensed under the same terms.  
See [LICENSE](LICENSE), [extension/icons/LICENSE](extension/icons/LICENSE) and
[NOTICE.md](NOTICE.md).
