# AMO reviewer notes

Paste the block below into **Notes for Reviewers** if you submit through the
web UI instead of `web-ext sign --amo-metadata amo/metadata.json`.

---

Vimceratops is a modal keyboard layer for editable fields. It injects one
content script into all frames and all URLs because the feature must work in
any editable field, including cross-origin editor iframes such as Google Docs'
hidden accessibility editor and Notion's block editor.

Permissions and host access:

- `<all_urls>` and `all_frames` are required for that universal editor
  support. The content script listens for keys targeted at editable elements
  and reads the focused field's text locally only for Vim operations such as
  yank, put and search. Nothing is collected, stored remotely or transmitted;
  no browsing history, credentials or telemetry is read.
- `match_about_blank` supports editors created inside dynamically inserted
  about:blank iframes.
- `clipboardWrite` is used only after a user-initiated yank, to copy the yanked
  text to the system clipboard as a convenience. Deletes and changes fill the
  in-page unnamed register only. There is no clipboard read.
- `storage` keeps the extension's own settings locally: the global and per-site
  switches, mode-badge styling, an optional user stylesheet and optional keymap
  overrides. It is `browser.storage.local`, so nothing is synced or
  transmitted. The options page writes the same object.
- The options page embeds a playground in an extension-page iframe. It loads
  the same `content.js` bundle and receives the current unsaved form values
  over an in-memory postMessage channel; nothing is written to storage by that
  channel. The options page also loads `content.js` directly for its Custom
  CSS and Keymaps textareas; editor activation there is restricted to those
  marked textareas, and the user stylesheet is not applied to the settings
  page itself.

There is no background page, no remote code, no eval and no extension-initiated
network request. Settings are stored locally and never leave the browser. A
user-imported stylesheet is arbitrary CSS authored by the user; like any page
stylesheet it can reference remote resources, but the extension itself does
not fetch it and the options page only reads a file the user explicitly
chooses. Password inputs and payment-card fields are deliberately excluded
from activation by default; an explicit opt-in in the options page can include
them.

The production bundle is built with esbuild. A source archive with exact build
instructions is attached. The engine is derived from Tridactyl (Apache-2.0)
and the Docs recipe from Vim-For-Docs (Apache-2.0); attribution is in
NOTICE.md.
