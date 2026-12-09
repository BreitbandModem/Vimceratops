# Tridactyl bindings plan

Status: implemented on the local Vimceratops and Tridactyl branches. Option B
is the primary direction; Option A is available for the default visual `f`
through the `hintRules` setting.

This document records two related ways to get site-specific and Tridactyl-native
behaviour into Vimceratops:

- **Option A:** extend the external `hint` command with validated hint flags.
- **Option B:** expose a dedicated external binding map that Vimceratops can
  dispatch keys into.

The current generic Tridactyl external API (`ping`, `mode`, `unfocus`, `hint`,
`bindings`, `runbinding`) is implemented on the Tridactyl branch
`feature/external-api`. The guest side in Vimceratops uses it for the
visual-mode host hint, the release sequence, user-configured external bindings,
and per-site `hintRules` arguments. Both options below are implemented; Option B
remains the broader mechanism.

## Goals

1. Let a user add arbitrary Tridactyl bindings that work while the Vimceratops
   editor is in normal or visual mode.
2. Make the Slack case possible: visual-mode `f` should hint only the text
   formatting buttons, configured per site.
3. Keep the guest authoritative for editor focus, selection and visual mode.
4. Avoid the listener-order, sticky-mode and crash-recovery problems of making
   Tridactyl own raw keyboard events while the editor is focused.
5. Keep the security model explicit: only registered clients may call the API,
   and only user-configured bindings are exposed.

## Option A — extend `hint` with flags

### Idea

Allow the external `hint` command to receive a subset of Tridactyl's normal
`:hint` arguments. A Vimceratops per-site setting then supplies a selector, and
the guest sends something equivalent to:

```text
hint -c "[data-qa='texty-formatting-button'], .c-texty_button"
```

This is the smallest way to get site-specific hint targets.

### Validation strategy

Use Tridactyl's existing parser rather than string matching:

```ts
const config = HintConfig.parse(args)
```

Then reject semantic fields that create code-execution paths. The current
recommendation is:

- reject `config.callback !== null` (`-F`, JavaScript callback)
- reject `config.excmd !== null` (`-W`, arbitrary excmd)

`-W` is important even though the original request was to block only `-F`:
`hint -W js …` or `hint -W shell …` is arbitrary Tridactyl command execution.
If only `-F` is blocked, the external API is no longer a narrow interface.

Other flags are policy decisions, not parser bypasses:

- `-fr` compiles a client-supplied regex and can cause ReDoS.
- `-!` performs the action immediately on every match.
- `-k`/`-K` remove elements.
- `-t`, `-b`, `-w`, `-s` and `-a` open tabs/windows or save resources.
- `-r` starts text-to-speech.

A permissive implementation can allow these and document them as capabilities.
A narrower implementation can reject the destructive/open modes.

Validation must operate on the parsed config, not the raw argument strings.
That automatically handles combined flags such as `-cF` and `-cW`.

### Execution

Refactor the hint path so validation and execution use the same config:

```ts
hintWithConfig(config)
```

The existing `hint` excmd and the external API can both call it. This avoids
validating one parse and executing another.

### Vimceratops `hintRules` setting

If Option A is revived, add an advanced JSON setting:

```ts
interface HintRule {
    pattern: string
    selector?: string
    excludeSelector?: string
    textFilter?: string
    includeDefaultHintables?: boolean
}
```

Example:

```json
[
  {
    "pattern": "app.slack.com",
    "selector": "[data-qa='texty-formatting-button'], .c-texty_button"
  }
]
```

Rules are ordered; first match wins, using the same host/regex matching as the
existing site rules. The guest resolves the matching rule for its own frame
and converts it to safe `hint` arguments:

- `selector` → `-c` (or `-C` when `includeDefaultHintables` is true)
- `excludeSelector` → `-x`
- `textFilter` → `-f`
- when a selector is present, append `-J` so JavaScript-only hintables outside
  the selector are not added

No `hintArgs` capability flag is needed while the API is early and both sides
are updated together. Old hosts reject the arguments and the guest can fall
back to a plain hint.

### Option A trade-offs

Pros:

- Small host change.
- Reuses Tridactyl's hint UI, selector matching and click action.
- No new binding namespace or guest keymap merging.
- Easy to understand for one site.

Cons:

- Exposes a CLI-like argument surface.
- Needs a Vimceratops-specific `hintRules` setting and options JSON editor.
- Still only covers hinting; it does not fulfil the broader goal of adding
  arbitrary Tridactyl bindings in normal/visual mode.
- The callable action is fixed to hinting.

Status: **implemented** as the target-selection subset. `-F`, `-W`, `-pipe`,
rapid/immediate modes, action/open modes, `-V` and `-fr` are rejected; the
guest's `hintRules` setting supplies `-c`/`-C`, `-x`, `-f` and `-J`.

## Option B — external binding dispatch

### Model

The guest remains the only key dispatcher. Tridactyl exposes a dedicated
binding namespace. The guest fetches the keys bound there and merges them into
its own normal/visual/visual-line maps. When a key matches, the guest asks
Tridactyl to run the binding for that key.

Tridactyl never processes raw keys for this feature. This avoids:

- two extensions racing on `window` capture listeners,
- making a custom `contentState.mode` sticky,
- unmatched normal-mode keys typing into the editor,
- the guest crash leaving Tridactyl stuck in a custom mode,
- a reverse mode-event channel just to know when a hint finished.

### Binding namespaces

Use generic configuration names:

- `externalmaps` — bindings available in every guest context.
- `externalnormalmaps` — bindings for guest normal mode.
- `externalvisualmaps` — bindings for guest visual mode.
- `externalvisuallinemaps` — bindings for guest visual-line mode.

The host merges `externalmaps` with the context-specific map; the
context-specific map wins.

These are binding namespaces, not live Tridactyl modes. The user configures them
with the normal `bind`/`bindurl` commands:

```vim
" All guest contexts
bind --mode=external gs hint -c ".some-toolbar"

" Guest visual mode only
bind --mode=externalvisual f hint -c "[data-qa='texty-formatting-button'], .c-texty_button"

" Guest visual-line mode only
bind --mode=externalvisualline F hint -c ".formatting-button"

" URL-scoped
bindurl '^https://app\.slack\.com' --mode=externalvisual f hint -c "..."
```

No live `mode external` switch is involved. Tridactyl can stay in insert or
whatever state it was already in.

### API additions

Add two external commands.

#### `bindings`

Request:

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
  "bindings": {
    "normal": ["f", "gs"],
    "visual": ["f"],
    "visualline": []
  }
}
```

Only canonical key strings are returned, never command strings. The guest only
needs the keys to merge them into its parser.

#### `runbinding`

Request:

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

Unknown/stale key:

```json
{ "ok": true, "handled": false }
```

The host resolves the key internally and runs the configured command with
`controller.acceptExCmd(command, "content")`. `acceptExCmd` awaits async
commands, so a `hint` binding resolves only when the hint is selected or
cancelled. That gives the guest the completion signal it needs.

### Host implementation

Add `bindings` and `runbinding` to the external API command list and response
type:

```ts
bindings?: Record<string, string[]>
handled?: boolean
```

Validation:

- `bindings` takes 1–8 context strings.
- `runbinding` takes exactly two strings: context and key.
- Context pattern: `^[A-Za-z0-9_-]{1,32}$`.
- Key length cap: roughly 256 characters.
- The host only composes `externalmaps` and `external${context}maps`; a client
  can never address `nmaps`, `imaps`, etc.

Canonical key handling:

- Use `keyseq.parseMapstr(rawKey)` to detect explicit `<D-…>` / `<U-…>`
  bindings.
- Use `keyseq.canonicaliseMapstr(rawKey)` to produce the stable key string sent
  to the guest.
- Filter out inheritance markers (`🕷🕷INHERITS🕷🕷`); external maps do not
  support inheritance initially.
- Filter out explicit keydown/keyup-direction bindings.
- Skip invalid keys that fail to parse.
- De-duplicate canonical keys.
- Sort for deterministic responses if useful.

Dependencies injected from `content.ts`:

```ts
externalBindingMap(context: string): Record<string, string>
runExternalBinding(command: string): Promise<unknown>
```

`content.ts` supplies:

```ts
externalBindingMap: context => ({
    ...(config.get("externalmaps") || {}),
    ...(config.get(`external${context}maps`) || {}),
})
runExternalBinding: command => controller.acceptExCmd(command, "content")
```

Binding resolution:

1. Canonicalise the requested key.
2. Find the raw map entry whose canonical form matches.
3. Execute its command string.
4. Return `handled: false` if there is no match.

No command text crosses the message channel.

### Guest implementation

`src/host.ts`:

- `fetchHostBindings(contexts: string[]): Promise<Record<string, string[]>>`
- `requestHostRunBinding(context: string, key: string): Promise<{ handled: boolean }>`

Refresh rules:

- Fetch when an editor first activates on a page.
- Clear cached bindings on deactivate/release so re-entering refreshes.
- If Tridactyl config changes while the guest stays focused, the user reloads
  or refocuses. Document this initially.

`src/keymaps.ts`:

- Add `setExternalBindings(bindings: Partial<Record<Mode, string[]>>)`.
- For each supported guest mode, append synthetic entries:
  ```text
  key → "tridactyl.runbinding <context> <key>"
  ```
- Build order:
  1. guest defaults
  2. user keymap overrides
  3. external bindings
- External exact bindings therefore override guest exact bindings.
- External prefixes participate in the normal prefix matcher.
- This allows `f` to mean find-char in normal mode while
  `externalvisualmaps.f` customises visual-mode hinting.

`src/content.ts`:

- Add `hostOwnsKeyboard` (currently `hostHint`) used for both hint and external
  binding dispatch.
- Generic host-action lifecycle:
  1. key matches an external binding,
  2. guest swallows the event,
  3. snapshot selection, visual-line state and guest mode,
  4. set `hostOwnsKeyboard`,
  5. call `requestHostRunBinding(context, key)`,
  6. Tridactyl executes and awaits the binding,
  7. restore focus, selection, line state and mode in `finally`,
  8. clear the flag.
- Refactor `runHostHint` into a generic `runHostAction(action)` helper used by
  both the default hint and external bindings.

`src/router.ts`:

```ts
if (name === "tridactyl.runbinding") {
    await runHostBinding(args[0] as Mode, args[1])
    return
}
```

Canonical host keys contain no whitespace. Space is canonicalised as
`<Space>`, so argument splitting is safe.

### Interaction with the existing hint command

- Option A is implemented for the default visual `f` through `hintRules`.
- The external `hint` command now accepts the validated target-selection flags.
- The existing visual `f` default continues to work with no rules configured.
- A user who wants Slack formatting buttons can either add a `hintRules` entry
  or bind `f` in `externalvisual` to a normal Tridactyl `hint -J -c …` command.
- With no external binding, visual `f` behaves as the `hintRules` setting
  describes; with no rule, it is a plain hint.
- No Vimceratops `hintRules` setting is needed for the Slack case.
- If no external binding is added, visual `f` behaves exactly as today.

## Precedence and limitations

Initial precedence:

- Guest maps are the base.
- External exact bindings override guest exact bindings.
- External prefixes are merged into the guest parser.
- Exact matches win over prefixes.
- A host binding that shadows a guest sequence makes the guest sequence
  unreachable until the host binding is removed.

Initial limitations:

- Supported guest contexts: `normal`, `visual`, `visualline`.
  `operator`/`char` can be added later.
- Counts are not forwarded. `3j` remains a guest count, not a host count.
- Alt/Meta chords are ignored by the guest key handler, so external bindings
  using them will not trigger.
- Explicit `<D-…>` / `<U-…>` host bindings are filtered out.
- Keyup-specific semantics are not preserved.
- URL-scoped external maps use the top-frame URL because the host handler runs
  there. Frame-specific URL rules are a later enhancement.
- Changing Tridactyl bindings while the guest stays focused requires a
  reload/refocus to refresh the key list.
- A binding that never resolves keeps the guest suspended until it finishes.
  This is deliberate: the host owns the keyboard during the binding.

## Security model

Option B grants registered clients the ability to invoke any binding in the
external maps, programmatically, without a real key press. This is the
trade-off for supporting arbitrary Tridactyl bindings.

Rules:

- `externalmaps` and `external<context>maps` are a grant to registered clients.
- Do not inherit `nmaps` into them.
- Keep the client allowlist small.
- Only add commands that a registered client is allowed to run.
- The host never accepts command strings from the client; it accepts only
  context and key, then resolves against user-configured maps.
- A malicious or compromised client can trigger every binding in those maps.
  Keep sensitive bindings out.
- Multiple clients currently share the external namespace. Per-client
  namespaces or sender-ID-to-context mapping can be added later.

## Option comparison

| | Option A: hint flags | Option B: binding dispatch |
| --- | --- | --- |
| Scope | Hinting only | Arbitrary Tridactyl bindings |
| Where config lives | Vimceratops `hintRules` | Tridactyl `external*` maps |
| Host change | Extend `hint` arguments and validation | Add `bindings`/`runbinding` |
| Guest change | Per-site hint rules and arg building | Fetch keys, merge keymaps, dispatch |
| Listener-order risk | None | None |
| Sticky-mode risk | None | None |
| Hint completion | Awaited by `hint` | Awaited by `runbinding` |
| Flexibility | Selector/filter options | Any user-configured Tridactyl command |
| Security surface | Allowed hint flags | All bindings in external maps |
| Status | Implemented (target-selection subset) | Implemented |

Option A is a useful complement for the default visual `f`; Option B remains
the broader mechanism for arbitrary Tridactyl bindings.

## Implementation plan

### Option A — validated hint arguments

1. Allow `hint` arguments in the external protocol envelope.
2. Parse them with `HintConfig`; reject callbacks, excmds, pipes,
   rapid/immediate modes, action/open modes, invisible elements and regex
   filters; reject parser warnings.
3. Re-serialise the validated config into canonical `-c`/`-C`, `-x`, `-f` and
   `-J` arguments and run only those.
4. Add the guest `hintRules` setting, first-match host resolution and
   `hintArgsFor` conversion.
5. Fall back to a plain hint when the host rejects the arguments.
6. Add unit tests for parsing, rejection, canonicalisation, setting sanitising,
   rule matching and fallback, and an options-page JSON editor.

### Phase 1 — Tridactyl external bindings

1. Add `bindings` and `runbinding` to the protocol and type definitions.
2. Implement context validation and key canonicalisation.
3. Merge `externalmaps` with `external<context>maps`.
4. Resolve and execute bindings via `controller.acceptExCmd`.
5. Add unit tests for canonicalisation, filtering, precedence and execution.
6. Extend the client-facing integration test to demonstrate `bindings` and
   `runbinding`.

### Phase 2 — Vimceratops host client

1. Add `fetchHostBindings` and `requestHostRunBinding` to `src/host.ts`.
2. Add `setExternalBindings` to `src/keymaps.ts`.
3. Refresh bindings on activation and clear on deactivate.
4. Add the `tridactyl.runbinding` dispatch command.
5. Generalise the host action lifecycle and reuse it for hints.
6. Add guest unit tests for keymap merging, precedence, dispatch, suspension
   and restoration.

### Phase 3 — Documentation

- Tridactyl `src/interop/README.md`: external map names, `bind`/`bindurl`
  examples, `bindings`/`runbinding`, security note.
- Vimceratops `TRIDACTYL_INTERFACE.md`: Option B API, no live mode switch,
  limitations.
- Vimceratops `README.md`: user-facing Tridactyl binding examples.
- `NEXT_STEPS.md`: record both options as implemented, with Option B as the
  broader mechanism and Option A available through `hintRules`.

### Phase 4 — Integration test

Extend `tests/smoke.cjs --tridactyl`:

1. Configure Tridactyl:
   ```js
   cmds.bind("--mode=externalvisual", "f", "hint", "-c", ".slack-format-button")
   ```
2. Add a Slack-like toolbar to the fixture:
   - two `.slack-format-button` buttons,
   - one `.other-button` that must not be hinted.
3. Enter visual mode and press `f`.
4. Assert only the formatting buttons receive hints.
5. Select one and verify the click, focus, selection and visual-mode restore.
6. Assert normal-mode `f` still performs find-char.

### Phase 5 — Full verification

- Tridactyl: unit tests, integration test, typecheck, build, zip.
- Vimceratops: typecheck, unit tests, full e2e, package smoke, Tridactyl
  coexistence smoke, lint.
- Rebuild both artifacts and update the smoke path if needed.

## Decisions to confirm

Recommended defaults:

- Namespace names: `external`, `externalnormal`, `externalvisual`,
  `externalvisualline`.
- API commands: `bindings` and `runbinding`.
- Contexts initially: `normal`, `visual`, `visualline`.
- External exact bindings override guest exact bindings.
- One shared external namespace for all registered clients initially.
- No live Tridactyl mode switch.
- Keep the no-argument `hint` command for the default visual `f`.

Open items:

- Whether to block only `-F` or also `-W` if Option A is revived.
- Whether to support `operator` as a fourth external context.
- Whether external maps should ever support inheritance from `nmaps`
  (recommended: no).
- Whether multiple registered clients need per-client namespaces.
