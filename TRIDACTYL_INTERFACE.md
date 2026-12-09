# Tridactyl host interface

Snapshot: 2026-12-08. Status: implemented on the local Tridactyl fork
(`feature/external-api`); upstreaming it is a separate decision.

This document defines the narrow external interface between Vimceratops (the
guest) and Tridactyl (the host). It replaces the earlier claim/stand-down
proposal for the current feature set.

The API itself is generic: any client extension can register its manifest ID
with Tridactyl and use the same four commands. Vimceratops is the first client.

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
  the sender itself. The host keeps an allowlist of registered client extension
  IDs in `REGISTERED_CLIENTS`; this client uses the permanent Vimceratops ID
  `{12592dde-4ffd-491c-bd88-4d144050e12f}`. No runtime-configured development
  ID is provided: temporary Firefox add-ons use the manifest ID, and the
  handler is tested with synthetic senders. A test-only build may compile in
  another ID if that ever becomes necessary.
- Messages are scoped to the sender's tab with `sender.tab.id`; a caller cannot
  choose another tab. Host commands run in the top frame of that tab, because
  that is where Tridactyl's controller lives. Tridactyl is not present in
  cross-origin child frames.
- Envelopes are versioned and shape-checked: `api === "tridactyl"`,
  `version === 1`, a known `command`, and a string array for `args` with a
  length cap. Unknown commands, versions, or argument types are rejected.
- Unauthorized senders are ignored. The handler does not fall back to a
  different sender or tab.

Tridactyl has more than one published ID depending on the build. The guest
tries this order:

- `tridactyl.vim.fork@bidlingmeyer.dev.xpi` (local development fork)
- `tridactyl.vim@cmcaine.co.uk` (stable AMO build)
- `tridactyl.vim.betas@cmcaine.co.uk` (beta build)
- `tridactyl.vim.betas.nonewtab@cmcaine.co.uk` (beta without new-tab page)

The local development fork keeps its own manifest ID, so the guest must try
it too. The order lives in `src/host.ts` and can be adjusted if a profile needs
a different preference.

## API

### Envelope

Request:

```json
{
  "api": "tridactyl",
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

No arguments. Returns capabilities, version and the current Tridactyl mode:

```json
{
  "ok": true,
  "api": "tridactyl",
  "version": 1,
  "commands": ["ping", "mode", "unfocus", "hint"],
  "mode": "normal"
}
```

The `mode` field is the current content mode (`normal`, `insert`, `hint`,
`ignore`, etc.). The guest uses `ping` for feature detection and fallback. A
missing Tridactyl,
an unpatched Tridactyl, or a disabled/superignored tab must fail this call
rather than blocking the editor. `ping` is therefore forwarded to the
top-frame content script like every other command; answering it in the
background alone would report success in a superignored tab.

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
{ "api": "tridactyl", "version": 1, "command": "mode", "args": ["normal"] }
```

### `unfocus`

Calls Tridactyl's existing `unfocus` command. No arguments.

- Blurs Tridactyl's deep active element.
- Resets Tridactyl hint state.
- In the current implementation the hint reset also sets `contentState.mode`
  to `normal`; the explicit `mode normal` in the release sequence keeps the
  client's intent clear and remains correct.

Example:

```json
{ "api": "tridactyl", "version": 1, "command": "unfocus", "args": [] }
```

### `hint`

Starts Tridactyl's normal hint mode and resolves when the hint is selected or
cancelled. No arguments in version 1.

- `hint` is mode-agnostic: it sets Tridactyl's hint mode regardless of whether
  Tridactyl currently considers itself insert or normal.
- It returns after the selected hint's action has run.
- Cancellation (Escape/`hint.reset`) and "no hint targets" both resolve with
  `status: "cancelled"`.
- A hint is rejected with `ok: false` while another hint is already active.
- The result must be serializable. Do not return a DOM element. The value the
  vanilla `hint` command resolves with is the selected action's return value;
  the content handler reports `selected` for any non-empty value and includes
  `target` only when that value is an element. Actions that return `undefined`
  are still `selected`, just without a `target`.
- Transport failures and thrown errors are reported as `ok: false` with an
  `error`. `status: "unavailable"` is the guest-side result when the host
  cannot be reached; it is not a normal host response.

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

`status` is `selected` or `cancelled` in a successful host response; the
guest synthesizes `unavailable` when the host cannot be reached. `target` is
present only for `selected`, and only for fields that are safe to serialize.
The raw element may be used inside Tridactyl to perform the action, but it is
not sent over the message channel.

Safe hint flags (`-b`, for example) can be added later if needed. Version 1
accepts no hint arguments so that no callback/eval path exists.

## Client usage

### Hint from visual mode

Tridactyl's controller is top-frame only and hooks same-origin frames. A guest
in a cross-origin frame must not call `hint`: the request would hint the top
page, not the editor's frame. The guest should keep the existing visual state
and show a one-time notice instead. Release can still run, because the guest
blurs its own editor before asking the host.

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
   keys or deactivate on focus/mouse events. The guest should keep focus in the
   editor so the live selection survives; Tridactyl's window-level hint
   listener still receives the keys. A key that would edit text may be
   `preventDefault`ed without `stopPropagation`: Tridactyl still observes it,
   but the editor cannot type during the asynchronous hint startup.
4. Await `hint`.
5. On `selected`, `cancelled`, `unavailable` or an error, clear the flag. If
   the source editor is still connected, focus it, restore the saved selection,
   restore the visual-line state, and restore the saved mode. Do not call
   `focusinput`.

Tridactyl's hint action may focus the clicked target or blur the editor; the
guest's saved selection and focus restore are what make the round trip safe.
If the editor has been replaced or the tab navigated, skip restoration.

### Release to the host

Recommended sequence:

1. The guest blurs its exact editor (`state.editor`) and the deep active
   element. This is a fallback for wrappers that defeat `unfocus` (for example
   some Notion overlays).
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

- `src/interop/external_api_types.ts` holds the request/response types and
  protocol constants (`api: "tridactyl"`, version 1, command list). This is the
  file a client can read as the interface definition. A brief usage guide
  lives in `src/interop/README.md`.
- `src/interop/external_api.ts` holds command/argument validation, safe target
  serialization and the `REGISTERED_CLIENTS` allowlist. Add a client's manifest
  ID there; unauthorized senders are ignored.
- `src/interop/external_api_background.ts` registers the
  `browser.runtime.onMessageExternal` listener from `background.ts`. It checks
  `sender.id`, validates the envelope, forwards to the top frame with
  `browser.tabs.sendMessage(tabId, ..., { frameId: 0 })`, and returns the
  content response.
- `src/interop/external_api_content.ts` invokes the vanilla `mode`, `unfocus`
  and `hint` implementations and returns the post-state. `content.ts`
  registers it only after the `superignore` check, so a disabled tab cannot
  answer. The listener returns a Promise from `browser.runtime.onMessage`
  rather than deferring `sendResponse`; the existing messaging helper does not
  propagate asynchronous responses.
- A dedicated `external_api_command` tab message type is declared in
  `src/lib/messaging.ts`.
- For `hint`, wrap the returned value in a serializable descriptor before
  sending the response.
- Optionally add a client to `src/lib/extension_info.ts`'s
  `KNOWN_EXTENSIONS` for the reverse direction later.
- Tests: unauthorized sender rejected; `js`/`native`/unknown commands
  rejected; `mode`/`unfocus` post-state; `hint` selected, cancelled and
  no-targets; tab close/navigation; no content script. A client-facing
  integration test calls `browser.runtime.sendMessage` with the documented
  envelope and serves as a usage template.

## Vimceratops implementation sketch

- `src/host.ts`: Tridactyl ID list, `ping`, `mode`, `unfocus`, `hint`,
  envelope/response types, a small request timeout for `ping`, and the
  `releaseToHost` sequence.
- `src/host_hint.ts`: the visual-mode round trip. It snapshots, suspends,
  awaits the host, and restores the source editor and mode.
- `src/selection.ts`: direction-aware snapshots for text fields and
  contenteditable editors. `src/vim/visual.ts` exposes matching
  snapshot/restore helpers for the internal visual-line state.
- Add the `tridactyl.hint` command to `dispatchExstr` and the keymap command
  validator. Update `COMMANDS.md` with the user-facing command.
- Add `f` to the visual and visual-line maps. The guest-only map additions
  live in `src/keymaps.ts`; an unavailable host is a no-op with a one-time
  notice, not a broken map.
- Add the `hostHint` suspension checks at the top of `onKeyDown`,
  `onKeyPress`, `focusin`, `focusout` (including its timer), `mousedown`,
  `mouseup`, `activateIfFocused` and the settings-change activation path.
- Use the release sequence for `escapeReleases` instead of the current
  `document.activeElement.blur()` path. The guest blur remains the fallback.
- Tests: unit tests for snapshot/restore and unavailable-host fallback; a
  real integration smoke against a patched Tridactyl artifact for hint
  selection, cancellation, selection/mode restoration, release and no double
  key handling.

## Compatibility and limitations

- **Cross-origin iframes.** Tridactyl's controller is top-frame only and hooks
  same-origin iframes. A guest in a cross-origin iframe must not start a host
  hint, because the request would target the top page; the guest keeps its
  visual state and shows a one-time notice. Release still works because the
  guest blurs its own editor first. Same-origin iframes and the top frame work.
  A future `all_frames` Tridactyl build or a guest hint fallback would be
  needed for cross-origin editors.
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
- Is a structured composite (validated command list, not a raw string) worth
  adding for atomic release, or are the two calls sufficient?

Decided for version 1:

- `mode` keeps vanilla behaviour: a type/length check only, then report the
  resulting mode.
- The `f` mapping in `visual`/`visualline` is on by default. An unavailable or
  cross-origin host is a no-op with a one-time notice; a user override or an
  empty mapping can remove it.
- The guest tries the local fork, stable, beta and beta-nonewtab IDs. Callers
  may reorder their own list, but no runtime configuration is required.
- A cross-origin iframe keeps the guest's visual state and shows the notice;
  it does not hint the top page.
