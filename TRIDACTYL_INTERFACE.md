# Tridactyl host interface

Snapshot: 2026-12-09. Status: implemented on the Vimceratops `main` branch
against Tridactyl's keymap-only external API.

This document defines the optional interface between Vimceratops (the guest)
and Tridactyl (the host). It replaces the earlier `mode`/`unfocus`/`hint`
proposal. Tridactyl exposes only a small key-invocation surface; the user owns
the commands in Tridactyl's external binding maps.

## Purpose

1. **Host hints from visual mode.** In `visual` or `visualline`, the user's
   Tridactyl binding can run `hint`. When the hint is selected or cancelled,
   Vimceratops restores the source editor, the selection (including direction)
   and the visual mode.
2. **Deterministic release to the host.** The guest can ask Tridactyl to run a
   user-configured `release` binding, typically `unfocus` followed by
   `mode normal`, instead of relying only on a blur.
3. **Site-specific Tridactyl bindings.** The user can add arbitrary bindings
   to Tridactyl's `external*` maps. The guest discovers the keys, merges them
   into its normal/visual/visual-line maps, and runs them by context and key.

The interface is deliberately small. It is not a remote command palette and
never accepts command text from the client.

## Design principles

- **Key-only.** Clients send a context and a canonical key. Tridactyl resolves
  the key against maps the user configured with `bind`/`bindurl`.
- **Discovery, not hard-coding.** The guest fetches the keys the user exposed,
  instead of maintaining a separate list of host commands.
- **Awaited completion.** `runbinding` resolves only after the binding
  finishes. A hint binding therefore gives the guest the completion signal it
  needs to restore focus and selection.
- **The guest owns its own mode.** Tridactyl does not learn about
  Vimceratops's visual/visual-line state.
- **No code paths.** No `js`, `jsb`, `native`, `exclaim`, `shell`, raw
  `composite` strings, hint arguments or hint callbacks cross the interface.
  A user binding may of course use any Tridactyl command, because the user
  wrote it in their own config.

## Non-goals

- Direct `hint`, `mode` or `unfocus` commands in the API.
- Hint arguments or hint target results.
- Claim/stand-down, guest ownership of non-editable/canvas surfaces, or
  synthetic-key support for default (canvas) Google Docs.
- A guest hint implementation.
- Replacing `focusinput` or asking Tridactyl to restore the guest's selection.

## Transport and trust

- Tridactyl listens with `browser.runtime.onMessageExternal` in its background
  script.
- Firefox does not support `externally_connectable`, so Tridactyl validates
  the sender itself. Only `sender.id` equal to the permanent Vimceratops ID
  `{12592dde-4ffd-491c-bd88-4d144050e12f}` is accepted.
- Messages are scoped to the sender's tab with `sender.tab.id`; a caller cannot
  choose another tab. Tridactyl forwards the command to the top frame of that
  tab, where its content controller and external maps live. Tridactyl is not
  present in cross-origin child frames.
- Envelopes are versioned and shape-checked: `api === "tridactyl"`,
  `version === 1`, a known command, and a string array for `args` with length
  caps. Unknown commands, versions, or argument types are rejected.
- Unauthorized senders are ignored. The handler does not fall back to a
  different sender or tab.

Tridactyl has more than one published ID depending on the build. The guest
tries, in order:

- `tridactyl.vim.fork@bidlingmeyer.dev.xpi` (local development fork)
- `tridactyl.vim@cmcaine.co.uk` (stable AMO build)
- `tridactyl.vim.betas@cmcaine.co.uk` (beta build)
- `tridactyl.vim.betas.nonewtab@cmcaine.co.uk` (beta without new-tab page)

The order lives in `src/host.ts` and can be adjusted if a profile needs a
different preference.

## API

### Envelope

Request:

```json
{
  "api": "tridactyl",
  "version": 1,
  "command": "bindings",
  "args": ["normal", "visual", "visualline"]
}
```

Success is always `{ "ok": true, ... }`; errors are
`{ "ok": false, "error": "..." }`.

### `ping`

No arguments. Returns the API and the supported commands:

```json
{
  "ok": true,
  "api": "tridactyl",
  "version": 1,
  "commands": ["ping", "bindings", "runbinding"]
}
```

The guest uses `bindings` as its availability probe; `ping` exists for
compatibility checks and future clients. A missing, unpatched or disabled host
must fail rather than block the editor.

### `bindings [contexts]`

Takes 1–8 context names (`^[A-Za-z0-9_-]{1,32}$`) and returns the canonical
keys configured in `externalmaps` plus `external<context>maps`:

```json
{
  "ok": true,
  "bindings": {
    "normal": ["gs"],
    "visual": ["f"],
    "visualline": ["F"]
  }
}
```

Only keys cross the channel. External maps never inherit from `nmaps`; explicit
keydown/keyup binds (`<D-…>`, `<U-…>`) and the inheritance marker are filtered
out. Keys are canonicalised, de-duplicated and sorted.

### `runbinding [context, key]`

Takes exactly two strings. The host canonicalises the key, finds the matching
entry in the merged external map for that context, and runs its command with
`controller.acceptExCmd(command, "content")`.

```json
{
  "ok": true,
  "handled": true
}
```

`acceptExCmd` awaits async commands, so a `hint` binding resolves only when the
hint is selected or cancelled. A stale or unknown key answers
`{ "ok": true, "handled": false }`. `handled` only says that a key resolved:
Tridactyl logs command errors and still reports `handled: true`, so the
response does not prove that the command succeeded.

## External binding namespaces

The user configures the host side with normal `bind`/`bindurl`:

```vim
" Optional deterministic handoff. `externalhost` is the host-protocol
" namespace; the guest never requests it during discovery.
bind --mode=externalhost release composite unfocus | mode normal

" Host hints from the guest's visual modes.
bind --mode=externalvisual f hint
bind --mode=externalvisualline F hint

" Per-site narrowing, e.g. Slack's formatting buttons.
bindurl '^https://app\.slack\.com' --mode=externalvisual f hint -J -c "[data-qa='texty-formatting-button'], .c_texty_button"
```

`contrib/tridactylrc` ships these suggested mappings. They are inert on a stock
Tridactyl build: `bind --mode=external` writes an ordinary `externalmaps`
config entry that only the patched host reads.

Actions in `externalhostmaps` are protocol calls, not guest keys. The guest
never includes `host` in `bindings`, so the `release` binding never becomes a
`r e l e a s e` prefix in the guest maps. It calls `runbinding host release`
directly from its release path.

These are binding namespaces, not live Tridactyl modes. Tridactyl may stay in
insert or any other state. The guest requests contexts `normal`, `visual` and
`visualline`; `externalmaps` is shared and `external<context>maps` overrides it
per key. `externalhostmaps` is reserved for direct protocol calls and is not
part of discovery. URL scoping uses the top frame's URL.

## Client usage

### Discovery

1. When an editor activates, call
   `bindings ["normal", "visual", "visualline"]`.
2. Merge each returned key into the matching guest map as
   `tridactyl.runbinding <context> <key>`.
3. External exact bindings override guest exact bindings; external prefixes
   participate in the normal matcher.
4. Clear the cached keys on deactivate or release. Refetch on the next
   activation or window focus; changing Tridactyl config while the guest stays
   focused does not need a reload.

The guest does not hard-code protocol keys: the `f`/`F` hint mappings come from
the user's external maps, so normal-mode `f` remains find-char.

### Running a host binding

1. A guest key matches an external key.
2. Snapshot the editor selection (including direction), the visual-line state
   and the guest mode.
3. Set `hostOwnsKeyboard`. The guest stops parsing keys and ignores
   focus/mouse events; it still `preventDefault`s editing keys without
   stopping propagation, so Tridactyl's window listener receives them.
4. Call `runbinding <context> <key>` and await the response.
5. In `finally`, restore focus, selection, visual-line state and mode, then
   clear `hostOwnsKeyboard`. If the source editor was replaced, leave the stale
   active state instead of restoring into it.

### Release

1. Blur the exact editor and the deep active element. This is the fallback for
   wrappers that defeat `unfocus`.
2. Call `runbinding host release`. The suggested binding runs
   `composite unfocus | mode normal`.
3. Do not block the UI on a missing host; the blur has already happened.

## Compatibility and limitations

- **Cross-origin iframes.** Tridactyl's controller is top-frame only and hooks
  same-origin frames. A guest in a cross-origin iframe does not use the host
  interface, because the request would target the top page. Same-origin
  iframes and the top frame work.
- **User activation.** Starting hint through the background is asynchronous.
  Tridactyl's `hintautoselect` can auto-click a single hint after the keydown
  gesture has ended. Most link actions still work; if a particular action
  needs transient activation, set `hintautoselect false` for that profile or
  use the guest's own hint implementation.
- **No hint result.** The guest learns when the hint finishes, not which
  element was selected. The binding itself performs the action.
- **No dynamic hint arguments.** Per-site selectors live in Tridactyl's
  `bindurl` configuration, not in a Vimceratops setting.
- **Refresh.** External keys are fetched on activation and window focus. A
  config change made while the guest stays focused is picked up on the next
  refocus or reload.
- **External binding limits.** Counts are not forwarded; Alt/Meta chords are
  ignored by the guest key handler; explicit keydown/keyup binds are filtered
  out; a binding that shadows a guest sequence makes the guest sequence
  unreachable until it is removed.
- **No default hint key.** Without `contrib/tridactylrc` (or equivalent
  external binds), the guest has no host hint mapping. The key is simply
  unmapped, exactly as before the host interface existed.

## Security

`externalmaps` and `external<context>maps` are a grant to every registered
client. Any registered client can invoke every binding in those maps
programmatically, without a real key press. Keep sensitive binds out of the
external namespace, keep the client allowlist small, and never inherit `nmaps`
into it.

## Why not claim/stand-down

The coexist path already works: the guest owns Escape in editables, the
recommended rc unbinds Tridactyl's insert/input Escape, and release hands the
keyboard back. A claim protocol would add persistent, failure-prone ownership
state: a guest crash, navigation, extension reload or missed release could
leave Tridactyl inert. Revisit only if a concrete feature requires the guest to
own keys on non-editable/canvas surfaces.
