# Tridactyl host interface

Snapshot: 2026-12-08. Status: proposed; not implemented. The host side is
expected to live in the local Tridactyl fork first; upstreaming it is a
separate decision.

This document defines the narrow external interface between Vimceratops (the
guest) and Tridactyl (the host). It replaces the earlier claim/stand-down
proposal for the current feature set.

## Purpose

The interface exists for two concrete jobs:

1. **Host hints from visual mode.** In `visual` or `visualline`, `f` asks
   Tridactyl to run its normal hint mode. When the hint is selected or
   cancelled, Vimceratops restores the source editor, the selection (including
   direction) and the visual mode.
2. **Deterministic release to the host.** The guest can hand the keyboard back
   to Tridactyl normal mode explicitly, instead of relying on a blur and hoping
   Tridactyl switches modes on the next key.

The interface is deliberately small. It is not a claim/stand-down protocol, a
remote command palette, or a general `excmd` endpoint.

## Design principles

- **Selected commands only.** The interface exposes four commands: `ping`,
  `mode`, `unfocus` and `hint`.
- **Vanilla semantics.** `mode` and `unfocus` call Tridactyl's existing
  commands with their existing behaviour. The client is responsible for
  choosing a sensible sequence, just as a user is responsible for a sensible
  bind.
- **No JavaScript, no arbitrary commands.** No `js`, `jsb`, `native`,
  `exclaim`, `shell`, raw `composite` strings, or `hint -F` callbacks cross the
  interface.
- **Every call reports the resulting host state.** The client can verify that
  its sequence achieved what it intended.
- **The guest owns its own mode.** Tridactyl does not learn about
  Vimceratops's visual/visual-line state. The guest suspends itself while
  Tridactyl hint mode owns the keyboard, then restores its own state.

## Non-goals

- Claim/stand-down, guest ownership of non-editable/canvas surfaces, or
  synthetic-key support for default (canvas) Google Docs. These are deferred;
  see [Why not claim/stand-down](#why-not-claimstand-down).
- Exposing the full Tridactyl command language or a generic remote-control API.
- Replacing `focusinput` or asking Tridactyl to restore the guest's selection.
  The guest knows the exact editor and selection and restores them itself.
- A guest hint implementation. That remains the fallback described in
  [NOTION_PLAN.md](NOTION_PLAN.md) Phase 8.

## Transport and trust

- Tridactyl listens with `browser.runtime.onMessageExternal` in its background
  script.
- Firefox does not support `externally_connectable`, so Tridactyl must validate
  the sender itself. Only `sender.id` equal to the permanent Vimceratops ID
  `{12592dde-ffd-491c-bd88-4d144050e12f}` is accepted. A development ID can be
  added behind a test/development setting, never enabled in a release build.
- Messages are scoped to the sender's tab with `sender.tab.id`; a caller cannot
  choose another tab. Host commands run in the top frame of that tab, because
  that is where Tridactyl's controller lives. Tridactyl is not present in
  cross-origin child frames.
- Envelopes are versioned and shape-checked: `api === "vimceratops"`,
  `version === 1`, a known `command`, and a string array for `args` with a
  length cap. Unknown commands, versions, or argument types are rejected.
- Unauthorized senders are ignored. The handler does not fall back to a
  different sender or tab.

Tridactyl has more than one published ID depending on the build. The guest
tries, in order or by configuration:

- `tridactyl.vim@cmcaine.co.uk` (stable AMO build)
- `tridactyl.vim.betas@cmcaine.co.uk` (beta build)
- `tridactyl.vim.betas.nonewtab@cmcaine.co.uk` (beta without new-tab page)

## API

### Envelope

Request:

```json
{
  "api": "vimceratops",
  "version": 1,
  "command": "mode",
  "args": ["normal"]
}
```

Response, common shape:

```json
{
  "ok": true,
  "mode": "normal",
  "editable": false,
  "hintActive": false
}
```

`mode`, `editable` and `hintActive` are read by Tridactyl after the command
has run. `editable` uses Tridactyl's own `isTextEditable` check on the deep
active element. On failure, `ok` is false and `error` describes the reason.

### `ping`

No arguments. Returns capabilities and version:

```json
{
  "ok": true,
  "api": "vimceratops",
  "version": 1,
  "commands": ["mode", "unfocus", "hint"]
}
```

The guest uses this for feature detection and fallback. A missing Tridactyl,
an unpatched Tridactyl, or a disabled/superignored tab must fail this call
rather than blocking the editor.

### `mode X`

Calls Tridactyl's existing `mode` command with the string `X`.

- No semantic whitelist: `X` is passed through as a string, as it is today.
  Useful values are `normal`, `insert`, `ignore` and `input`; `hint` is
  special (see below). `visual`, `gobble` and `nmode` are Tridactyl internals
  and are not useful for host handoff.
- `mode hint` remains available as vanilla behaviour, but it starts hinting
  and returns immediately. It has no completion signal. Use `hint` instead.
- A mode change does not change focus. Tridactyl's controller re-derives
  insert/normal from the key target on the next keypress. Therefore
  `mode normal` while the editor still has focus is temporary: the next key
  will put Tridactyl back into `insert`.
- The correct release sequence is `unfocus` first, then `mode normal`, and the
  client must check `editable` in the response.

Example:

```json
{ "api": "vimceratops", "version": 1, "command": "mode", "args": ["normal"] }
```

### `unfocus`

Calls Tridactyl's existing `unfocus` command. No arguments.

- Blurs Tridactyl's deep active element.
- Resets Tridactyl hint state.
- Does not change the mode itself.

Example:

```json
{ "api": "vimceratops", "version": 1, "command": "unfocus", "args": [] }
```

### `hint`

Starts Tridactyl's normal hint mode and resolves when the hint is selected or
cancelled. No arguments in version 1.

- `hint` is mode-agnostic: it sets Tridactyl's hint mode regardless of whether
  Tridactyl currently considers itself insert or normal.
- It returns after the selected hint's action has run.
- Cancellation (Escape/`hint.reset`) and "no hint targets" both resolve with
  `status: "cancelled"`.
- The result must be serializable. Do not return a DOM element.

Example response:

```json
{
  "ok": true,
  "status": "selected",
  "target": { "tag": "A", "id": "", "href": "https://example.com/" },
  "mode": "normal",
  "editable": true,
  "hintActive": false
}
```

`status` is one of `selected`, `cancelled` or `unavailable`. `target` is
present only for `selected`, and only for fields that are safe to serialize.
The raw element may be used inside Tridactyl to perform the action, but it is
not sent over the message channel.

Safe hint flags (`-b`, for example) can be added later if needed. Version 1
accepts no hint arguments so that no callback/eval path exists.

## Client usage

### Hint from visual mode

1. Map `f` in `visual` and `visualline` to a guest command such as
   `tridactyl.hint`. Normal-mode `f` remains find-char.
2. Before calling `hint`, snapshot:
   - for `<input>`/`<textarea>`: `selectionStart`, `selectionEnd`,
     `selectionDirection`;
   - for contenteditable: `anchorNode`, `anchorOffset`, `focusNode`,
     `focusOffset`, so the selection's direction is preserved;
   - the guest mode (`visual` or `visualline`);
   - the visual-line state where applicable.
3. Set a `hostHint` suspension flag. While it is set, the guest must not parse
   keys, swallow hint labels, or deactivate on focus/mouse events. The guest
   should keep focus in the editor so the live selection survives; Tridactyl's
   window-level hint listener still receives the keys.
4. Await `hint`.
5. On `selected`, `cancelled`, `unavailable` or an error, clear the flag. If
   the source editor is still connected, focus it, restore the saved selection,
   and restore the saved mode. Do not call `focusinput`.

Tridactyl's hint action may focus the clicked target or blur the editor; the
guest's saved selection and focus restore are what make the round trip safe.
If the editor has been replaced or the tab navigated, skip restoration.

### Release to the host

Recommended sequence:

1. The guest blurs its exact editor (`state.editor`). This is a fallback for
   wrappers that defeat `unfocus` (for example some Notion overlays).
2. Call `unfocus`.
3. Call `mode normal`.
4. Inspect the post-state. If `editable` is still true, the handoff did not
   complete; the guest may retry or fall back to its existing blur release.

The two calls are not atomic. In practice this is small: after focus leaves the
editor, Tridactyl's controller already switches to normal on the next keydown.
The explicit `mode normal` makes the immediate state deterministic and the
post-state lets the client verify it. If a real race appears, add a validated,
structured composite later; do not add a raw `composite` string endpoint.

The client controls the order. Calling `mode normal` before `unfocus` while the
editor is still focused is allowed by the vanilla API but will be undone by
Tridactyl's next-key mode switch. That is the caller's responsibility, matching
the existing `bind`/`mode` model.

## Tridactyl implementation sketch

- Add a small interop module (`src/interop/vimceratops.ts` or equivalent) and
  register it from `background.ts`.
- The background handler validates `sender.id`, envelope, version and command.
  It forwards to the top frame with `browser.tabs.sendMessage(tabId, ..., {
  frameId: 0 })`.
- Add a dedicated tab message type (for example `vimceratops_host`) to
  `src/lib/messaging.ts`.
- In the content script, invoke the vanilla `mode`, `unfocus` and `hint`
  implementations, then return the post-state. A helper reads
  `contentState.mode`, `isTextEditable(activeElement())` and
  `contentState.mode === "hint"`.
- For `hint`, wrap the returned element in a serializable descriptor before
  sending the response.
- Optionally add Vimceratops to `src/lib/extension_info.ts`'s
  `KNOWN_EXTENSIONS` for the reverse direction later.
- Tests: unauthorized sender rejected; `js`/`native`/unknown commands
  rejected; `mode`/`unfocus` post-state; `hint` selected, cancelled and
  no-targets; tab close/navigation; no content script.

## Vimceratops implementation sketch

- Add `src/host.ts`: Tridactyl ID list, `ping`, `mode`, `unfocus`, `hint`,
  envelope/response types and a small request timeout for `ping`.
- Add a guest command such as `tridactyl.hint` to `dispatchExstr` and the
  keymap command validator. Update `COMMANDS.md` with the user-facing command.
- Add `f` to the visual and visual-line maps, with a setting or automatic
  fallback when the interface is unavailable. A no-op with a one-time notice
  is better than breaking the existing visual maps.
- Add the `hostHint` suspension checks at the top of `onKeyDown`,
  `onKeyPress`, `focusin`, `focusout` (including its timer), `mousedown` and
  `mouseup`.
- Add selection snapshot/restore helpers. The search prompt's existing
  `cloneRange` path in `src/router.ts` is a starting point, but visual mode
  needs direction-aware restore (`setBaseAndExtent`), not only a cloned range.
- Use the release sequence for `escapeReleases` instead of the current
  `document.activeElement.blur()` path, with the current blur as fallback.
- Tests: unit tests for snapshot/restore and unavailable-host fallback; e2e
  with a patched Tridactyl artifact for hint selection, cancellation,
  selection/mode restoration, release and no double key handling.

## Compatibility and limitations

- **Cross-origin iframes.** Tridactyl's controller is top-frame only and hooks
  same-origin iframes. A guest in a cross-origin iframe can call the API, but
  hint keys in that frame will not reach Tridactyl. Same-origin iframes and
  the top frame work. A future `all_frames` Tridactyl build or a guest hint
  fallback would be needed for cross-origin editors.
- **User activation.** Starting hint through the background is asynchronous.
  Tridactyl's `hintautoselect` can auto-click a single hint after the keydown
  gesture has ended. Most link actions still work; if a particular action
  needs transient activation, set `hintautoselect false` for that profile or
  use the guest's own hint implementation.
- **Indicators.** Tridactyl may briefly report `normal` after hint while the
  editor is focused; the next key self-corrects to insert. The recommended rc
  already hides Tridactyl's insert/input indicator, so the guest badge remains
  authoritative.
- **Static unbind.** This interface does not remove the global insert/input
  Escape unbind. That remains the recommended coexistence setup. Removing it
  would require a scoped claim-like signal, which is deferred.
- **`mode hint`.** Vanilla `mode hint` starts hinting without completion
  reporting. Client code should use `hint`.

## Acceptance

- With both extensions installed: selecting text in Vimceratops visual mode,
  pressing `f`, selecting a Tridactyl hint and clicking completes the action;
  the source editor is focused again with the same selection direction and
  visual mode.
- Escape/cancel during hint restores the same selection and mode.
- Hint keys are handled by Tridactyl only; Vimceratops does not also act on
  them.
- `unfocus` followed by `mode normal` returns `editable: false` in a normal
  page and the next key reaches Tridactyl normal/page, not insert.
- Missing or unpatched Tridactyl fails `ping` cleanly; `f` remains harmless and
  the release path falls back to the current blur.
- Unauthorized senders and any attempt to use `js`, `native`, raw `composite`
  strings or unknown commands are rejected.
- Full Vimceratops unit/e2e suite and Tridactyl's tests stay green.

## Why not claim/stand-down

The earlier P4 proposed a persistent claim/stand-down handshake. Current
evidence does not justify it:

- Google Docs accessibility mode works; default canvas Docs is unsupported but
  Tridactyl's normal/visual modes still work there. The claim protocol alone
  would not make Vimceratops visual mode work on a canvas: the engine needs a
  DOM selection and text model, so a separate canvas adapter would still be
  required.
- The current coexistence path works: the guest owns Escape in editables, the
  recommended rc unbinds Tridactyl's insert/input Escape and hides its
  insert/input indicator, and escaping to Tridactyl modes is reliable.
- The main remaining benefit of claim would be removing the static unbind and
  letting the guest own non-editable keys. The former is a configuration
  convenience; the latter would duplicate Tridactyl's page-level normal mode.

A claim protocol adds persistent, failure-prone ownership state: a guest crash,
navigation, extension reload or missed release can leave Tridactyl inert. It
also needs a spoofable DOM signal or a larger external channel, plus
release-on-unload, frame coordination and watchdogs.

Revisit claim only if a concrete feature requires the guest to own keys on
non-editable/canvas surfaces. Even then, start with a narrow one-way "guest is
active in this editable" signal (runtime message, sender-ID validated) rather
than a bidirectional claim/release state machine.

## Open questions

- Should `hint` accept a small allowlist of safe flags such as `-b` later?
- Should `mode` enforce a type/length only, or document a semantic subset?
  Version 1 keeps vanilla behaviour and reports the resulting mode.
- Should the guest mapping for `f` be on by default or behind a setting?
- Which Tridactyl IDs should the guest try automatically, and in what order?
- Is a structured composite (validated command list, not a raw string) worth
  adding for atomic release, or are the two calls sufficient?
- What should the guest do in a cross-origin iframe: no-op, notice, or use its
  own hint implementation once Phase 8 exists?
