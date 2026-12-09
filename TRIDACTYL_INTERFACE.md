# Tridactyl host interface

Snapshot: 2026-12-09. Status: implemented on the local Tridactyl fork
(`feature/external-api`); upstreaming it is a separate decision.

This document defines the narrow external interface between Vimceratops (the
guest) and Tridactyl (the host). It replaces the earlier claim/stand-down
proposal for the current feature set.

The API itself is generic: any client extension can register its manifest ID
with Tridactyl and use the same commands. Vimceratops is the first client.

## Purpose

The interface exists for three concrete jobs:

1. **Host hints from visual mode.** In `visual` or `visualline`, `f` asks
   Tridactyl to run its normal hint mode. When the hint is selected or
   cancelled, Vimceratops restores the source editor, the selection (including
   direction) and the visual mode.
2. **Site-specific Tridactyl bindings.** The user can add arbitrary bindings to
   Tridactyl's `external*` maps. The guest fetches the key list, merges it into
   its normal/visual/visual-line maps, and asks Tridactyl to run the binding by
   context and key. Command strings never cross the channel.
3. **Deterministic release to the host.** The guest can hand the keyboard back
   to Tridactyl normal mode explicitly, instead of relying on a blur and hoping
   Tridactyl switches modes on the next key.

The interface is deliberately small. It is not a claim/stand-down protocol, a
remote command palette, or a general `excmd` endpoint.

## Design principles

- **Selected commands only.** The interface exposes six commands: `ping`,
  `mode`, `unfocus`, `hint`, `bindings` and `runbinding`.
- **Vanilla semantics.** `mode` and `unfocus` call Tridactyl's existing
  commands with their existing behaviour. The client is responsible for
  choosing a sensible sequence, just as a user is responsible for a sensible
  bind.
- **No JavaScript, no arbitrary client commands.** No `js`, `jsb`, `native`,
  `exclaim`, `shell`, raw `composite` strings, or `hint -F` callbacks cross the
  interface. `runbinding` accepts a context and a canonical key, then resolves
  the command against the user's own external maps.
- **Every call reports the resulting host state.** The client can verify that
  its sequence achieved what it intended.
- **The guest owns its own mode.** Tridactyl does not learn about
  Vimceratops's visual/visual-line state. The guest suspends itself while
  Tridactyl owns the keyboard, then restores its own state.

## Non-goals

- Claim/stand-down, guest ownership of non-editable/canvas surfaces, or
  synthetic-key support for default (canvas) Google Docs. These are deferred;
  see [Why not claim/stand-down](#why-not-claimstand-down).
- Exposing the full Tridactyl command language or a generic remote-control API.
- Accepting command strings from a client. `runbinding` only addresses the
  user's external binding maps.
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
  "commands": ["ping", "mode", "unfocus", "hint", "bindings", "runbinding"],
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

### `hint [flags]`

Starts Tridactyl's normal hint mode and resolves when the hint is selected or
cancelled. The optional arguments are `:hint` options. Vimceratops's
`hintRules` setting uses the target-selection flags for the default visual `f`
map, but the interface itself treats the rest as capabilities.

The host parses the arguments with `HintConfig` and rejects only the two
code-execution paths:

- `-F` callbacks,
- `-W` excmds (including `-W js …` and `-W shell …`).

Everything else is allowed — selectors (`-c`/`-C`), exclusions (`-x`), text
filters (`-f`/`-fr`), `-J`, `-V`, pipes, rapid/immediate modes and the
action/open modes. The arguments are then passed through to the vanilla `hint`
implementation. Combined flags such as `-Jc` or `-cF` are handled by
`HintConfig`, not by string matching.

- `hint` is mode-agnostic: it sets Tridactyl's hint mode regardless of whether
  Tridactyl currently considers itself insert or normal.
- It returns after the selected hint's action has run.
- Cancellation (Escape/`hint.reset`) and "no hint targets" both resolve with
  `status: "cancelled"`.
- A hint is rejected with `ok: false` while another hint is already active.
- An old host rejects any arguments with `hint takes no arguments`; the guest
  retries once with a plain `hint`, so visual `f` keeps working.
- The result must be serializable. Do not return a DOM element. The value the
  vanilla `hint` command resolves with is the selected action's return value;
  the content handler reports `selected` for any non-empty value and includes
  `target` only when that value is an element. Actions that return `undefined`
  are still `selected`, just without a `target`.
- Transport failures and thrown errors are reported as `ok: false` with an
  `error`. `status: "unavailable"` is the guest-side result when the host
  cannot be reached; it is not a normal host response.

Example request:

```json
{
  "api": "tridactyl",
  "version": 1,
  "command": "hint",
  "args": ["-J", "-c", "[data-qa='texty-formatting-button'], .c-texty_button"]
}
```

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

Version 1 accepts `:hint` arguments except the two code-execution paths,
`-F` and `-W`. Other flags are available to clients as capabilities.

### `bindings [contexts]`

Takes 1–8 context names (`^[A-Za-z0-9_-]{1,32}$`) and returns the canonical
keys the user configured for each one. The host composes
`externalmaps` + `external<context>maps`; the context-specific entry wins.
`nmaps`, `imaps` and the other built-in maps are unreachable by construction.

```json
{
  "api": "tridactyl",
  "version": 1,
  "command": "bindings",
  "args": ["normal", "visual", "visualline"]
}
```

Response:

```json
{
  "ok": true,
  "bindings": { "normal": ["f", "gs"], "visual": ["f"], "visualline": [] }
}
```

Only canonical key strings are returned. Keys are canonicalised with
Tridactyl's own parser, de-duplicated and sorted. Explicit keydown/keyup
bindings (`<D-…>`, `<U-…>`) and the inheritance marker are filtered out;
external maps do not inherit from `nmaps`.

### `runbinding context key`

Takes exactly two strings: a context and a key. The host canonicalises the key,
finds the matching entry in the merged external map, and runs its command with
`controller.acceptExCmd(command, "content")`. `acceptExCmd` awaits async
commands, so a `hint` binding resolves only when the hint is selected or
cancelled.

```json
{
  "api": "tridactyl",
  "version": 1,
  "command": "runbinding",
  "args": ["visual", "f"]
}
```

Response:

```json
{
  "ok": true,
  "handled": true,
  "mode": "normal",
  "editable": true,
  "hintActive": false
}
```

A stale or unknown key answers `{ "ok": true, "handled": false }`. No command
text crosses the message channel in either direction: the client only sends a
context and a key.

External maps are configured with normal `bind`/`bindurl`:

```vim
bind --mode=external gs hint -J -c ".some-toolbar"
bind --mode=externalvisual f hint -J -c "[data-qa='texty-formatting-button'], .c-texty_button"
bind --mode=externalvisualline F hint -J -c ".formatting-button"
bindurl '^https://app\.slack\.com' --mode=externalvisual f hint -J -c ".c-texty_button"
```

These are binding namespaces, not a live Tridactyl mode. Tridactyl can stay in
insert or whatever state it was already in. URL-scoped external maps use the
top frame's URL because the external handler runs there.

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

### Per-site hint rules

The default visual and visual-line `f` map reads `hintRules` from the guest
settings. Rules are ordered; the first pattern matching the editor's host wins,
using the same syntax as site rules.

```ts
interface HintRule {
  pattern: string
  selector?: string
  excludeSelector?: string
  textFilter?: string
  includeDefaultHintables?: boolean
}
```

The guest converts the rule into safe arguments:

- `selector` → `-c`, plus `-J` so JavaScript-only hintables outside the
  selector are not added (or `-C` when `includeDefaultHintables` is true,
  which keeps the defaults and therefore omits `-J`);
- `excludeSelector` → `-x`;
- `textFilter` → `-f`.

No rule means a plain hint. If the host rejects the arguments (old host or a
bad selector), the guest retries once with no arguments. Option B's
`externalvisualmaps.f` still overrides this path when configured.

### External Tridactyl bindings

1. When an editor first activates on a page, call
   `bindings ["normal", "visual", "visualline"]` and pass the result to
   `setExternalBindings`.
2. `src/keymaps.ts` appends synthetic entries in the order defaults → user
   overrides → external. The command is `tridactyl.runbinding <context> <key>`.
   External exact bindings therefore override guest exact bindings, and external
   prefixes participate in the normal matcher. Normal-mode `f` stays find-char
   while `externalvisualmaps.f` customises visual-mode hinting.
3. When a key matches, the guest swallows the event and follows the same
   suspend/run/restore lifecycle as a hint:
   snapshot selection, visual-line state and mode; set `hostOwnsKeyboard`;
   call `runbinding`; restore focus, selection, line state and mode in
   `finally`; clear the flag.
4. Clear the cached keys on deactivate or release so re-entering the editor
   refetches. A Tridactyl config change made while the guest stays focused is
   picked up by a reload or a refocus; there is no live subscription.

Supported guest contexts are `normal`, `visual` and `visualline`.
`operator`/`char` can be added later. Counts are not forwarded, and Alt/Meta
chords are ignored by the guest key handler, so external bindings using them
do not trigger.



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
  and `hint` implementations, and resolves `bindings`/`runbinding` against the
  injected external maps. For `hint` it parses the optional arguments with
  `HintConfig` and rejects only callbacks (`-F`) and excmds (`-W`) before
  passing the rest through.
  `content.ts` registers it only after the `superignore` check, so a disabled
  tab cannot answer. The listener returns a Promise from
  `browser.runtime.onMessage` rather than deferring `sendResponse`; the
  existing messaging helper does not propagate asynchronous responses.
- `content.ts` supplies `externalBindingMap(context)` (merged `externalmaps` and
  `external<context>maps`) and `runExternalBinding(command)` (the background
  controller's `acceptExCmd`), so command strings never leave the host.
- A dedicated `external_api_command` tab message type is declared in
  `src/lib/messaging.ts`.
- For `hint`, wrap the returned value in a serializable descriptor before
  sending the response. `bindings` returns only canonical keys; `runbinding`
  returns `handled` and the post-state.
- Optionally add a client to `src/lib/extension_info.ts`'s
  `KNOWN_EXTENSIONS` for the reverse direction later.
- Tests: unauthorized sender rejected; `js`/`native`/unknown commands
  rejected; `mode`/`unfocus` post-state; `hint` selected, cancelled and
  no-targets; context validation, key canonicalisation/filtering, precedence,
  stale-key `handled: false` and command execution; tab close/navigation; no
  content script. A client-facing integration test calls
  `browser.runtime.sendMessage` with the documented envelope and serves as a
  usage template.

## Vimceratops implementation sketch

- `src/host.ts`: Tridactyl ID list, `ping`, `mode`, `unfocus`, `hint`,
  `bindings`, `runbinding`, envelope/response types, a small request timeout
  for `ping`/`bindings`, and the `releaseToHost` sequence.
- `src/host_action.ts`: the generic host round trip. It snapshots the
  selection, visual-line state and mode, suspends the guest, awaits an action,
  and restores the source editor on every exit path. Both the default visual
  hint and external bindings use it.
- `src/hint_rules.ts`: converts the first matching `hintRules` entry into the
  safe `-c`/`-C`, `-x`, `-f` and `-J` arguments, or an empty list for a plain
  hint. `src/settings.ts` holds and sanitises the rules.
- `src/selection.ts`: direction-aware snapshots for text fields and
  contenteditable editors. `src/vim/visual.ts` exposes matching
  snapshot/restore helpers for the internal visual-line state.
- Add `tridactyl.hint` and `tridactyl.runbinding <context> <key>` to
  `dispatchExstr` and the keymap command validator. Update `COMMANDS.md` with
  the user-facing commands.
- Add `f` to the visual and visual-line maps. The guest-only map additions
  live in `src/keymaps.ts`; an unavailable host is a no-op with a one-time
  notice, not a broken map. `setExternalBindings` appends the host keys after
  the user's overrides and clears them on deactivate/release.
- Add the `hostOwnsKeyboard` suspension checks at the top of `onKeyDown`,
  `onKeyPress`, `focusin`, `focusout` (including its timer), `mousedown`,
  `mouseup`, `activateIfFocused` and the settings-change activation path.
- Use the release sequence for `escapeReleases` instead of the current
  `document.activeElement.blur()` path. The guest blur remains the fallback.
- Tests: unit tests for snapshot/restore, unavailable-host fallback, keymap
  merge/precedence/prefixes, dispatch and suspension; a real integration smoke
  against a patched Tridactyl artifact for hint selection, cancellation,
  selection/mode restoration, external formatting-button hints, normal-mode
  find-char, release and no double key handling.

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
- **External bindings refresh.** The guest fetches the key list when an editor
  activates and clears it on deactivate/release. Changing Tridactyl bindings
  while the guest stays focused needs a reload/refocus.
- **External binding limits.** Counts are not forwarded; Alt/Meta chords never
  reach the guest parser; explicit keydown/keyup binds are filtered out; a
  binding that shadows a guest sequence makes the guest sequence unreachable
  until it is removed. External maps never inherit from `nmaps`.
- **Security trade-off.** Every registered client can invoke every binding in
  the external maps without a real key press. Keep sensitive binds out of
  `external*` and the client allowlist small.

## Acceptance

- With both extensions installed: selecting text in Vimceratops visual mode,
  pressing `f`, selecting a Tridactyl hint and clicking completes the action;
  the source editor is focused again with the same selection direction and
  visual mode.
- Escape/cancel during hint restores the same selection and mode.
- Hint keys are handled by Tridactyl only; Vimceratops does not also act on
  them.
- With `externalvisualmaps.f` set to `hint -J -c ".format"`, visual `f` hints
  only the configured buttons, and normal-mode `f` still performs find-char.
- With a matching `hintRules` entry, the default visual/visual-line `f` sends
  only the safe flags, hints only its selector and restores the editor; an old
  host that rejects arguments falls back to a plain hint.
- A selected external binding runs its user-configured command; the guest
  restores focus, selection and visual mode afterwards.
- `unfocus` followed by `mode normal` returns `editable: false` in a normal
  page and the next key reaches Tridactyl normal/page, not insert.
- Missing or unpatched Tridactyl fails `ping` cleanly; `f` remains harmless and
  the release path falls back to the current blur. An old host rejects
  `bindings`, and the guest maps are left unchanged.
- Unauthorized senders and any attempt to use `js`, `native`, raw `composite`
  strings, unknown commands or client-supplied command strings are rejected.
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
