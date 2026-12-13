# Vimceratops Architecture

This is the consolidated technical architecture of Vimceratops: what ships, how
the runtime is put together, and how the test setup is organised. It is written
for contributors making design decisions; user-facing behaviour lives in
[README.md](../README.md), the day-to-day workflow in
[DEVELOPMENT.md](../DEVELOPMENT.md), the command surface in
[COMMANDS.md](../COMMANDS.md), and the optional host interface contract in
[TRIDACTYL_INTERFACE.md](TRIDACTYL_INTERFACE.md).

Current as of 2026-12-13. This is the **as-built** architecture after the
editing-surface migration (M0–M4): an `EditingSurface` contract sits between
the engine and its substrates. The design record, migration history and the
recorded native-channel boundary live in
[EDITING_SURFACE_TARGET.md](EDITING_SURFACE_TARGET.md). The remaining
implementation weaknesses and their ordered plan are in
[IMPLEMENTATION_PLAN.md](IMPLEMENTATION_PLAN.md).

Vocabulary used throughout, matching the code comments:

- **Guest** — Vimceratops. It never owns the whole page, only the focused
  editor while it is active.
- **Host** — Tridactyl, when installed. It owns the page's normal mode; the
  guest "borrows" the keyboard while an editor is focused.
- **Engine** — `src/vim/`, the extracted Vim command implementations.
- **Surface** — the `EditingSurface` contract in `src/vim/surface/` plus the
  flat, DOM and Ace drivers. `surface/testing/fake.ts` is the in-memory driver
  the unit tier uses as an executable spec.
- **Integration layer** — the rest of `src/`, which finds editors, parses keys,
  resolves surfaces, dispatches commands and draws UI.

## Contents

- [1. At a glance](#1-at-a-glance)
- [2. System context](#2-system-context)
- [3. Design philosophy](#3-design-philosophy)
- [4. Runtime architecture](#4-runtime-architecture)
  - [4.1 Frame topology and cross-frame channels](#41-frame-topology-and-cross-frame-channels)
  - [4.2 Activation and release lifecycle](#42-activation-and-release-lifecycle)
  - [4.3 The key pipeline](#43-the-key-pipeline)
  - [4.4 Editor targeting](#44-editor-targeting)
  - [4.5 The engine](#45-the-engine)
    - [The editing surface](#the-editing-surface)
  - [4.6 Site policies](#46-site-policies)
  - [4.7 UI layer](#47-ui-layer)
  - [4.8 The commandline prompt](#48-the-commandline-prompt)
  - [4.9 Settings, options page and playground](#49-settings-options-page-and-playground)
  - [4.10 The Tridactyl host interface](#410-the-tridactyl-host-interface)
  - [4.11 Trust boundaries](#411-trust-boundaries)
- [5. Design invariants](#5-design-invariants)
- [6. Build system](#6-build-system)
- [7. Test architecture](#7-test-architecture)
  - [7.1 Three tiers](#71-three-tiers)
  - [7.2 Unit tier (jsdom)](#72-unit-tier-jsdom)
  - [7.3 E2E tier (Selenium)](#73-e2e-tier-selenium)
  - [7.4 Sandboxes, capabilities and the coverage gate](#74-sandboxes-capabilities-and-the-coverage-gate)
  - [7.5 Package smoke tier](#75-package-smoke-tier)
  - [7.6 What each tier is for](#76-what-each-tier-is-for)
- [8. Repository map](#8-repository-map)
- [9. Reference tables](#9-reference-tables)
- [10. Current state and next steps](#10-current-state-and-next-steps)

## 1. At a glance

| Property | Value |
| --- | --- |
| Product | A Vim editing layer for Firefox text fields — inputs, textareas, `contenteditable`, rich editors |
| Manifest | MV2, Firefox desktop only, `strict_min_version` 142. Content script injected at `document_start`, `all_frames`, `match_about_blank`, `<all_urls>` |
| Runtime surface | Content script in every frame plus an options page. **No background script in production.** |
| Permissions | `clipboardWrite`, `storage` |
| Source | TypeScript; ~15.7k lines in `src/` — ~10.1k engine including the ~2.2k editing-surface layer, ~5.6k integration |
| Editing surface | One `EditingSurface` contract (`src/vim/surface/`) with flat, DOM and Ace drivers plus an in-memory fake; key-only Docs remains a native channel |
| Bundler | esbuild → two IIFE bundles: `content.js`, `options.js` |
| Command surface | 82 registered `vim.*` commands over a typed `CommandContext`/`Outcome` layer (`src/vim/commands.ts`, `src/vim/command.ts`), 11 native-key fallbacks |
| Modes | `insert`, `normal`, `visual`, `visualline`, `operator`, `char` |
| Settings | `browser.storage.local`, key `"settings"`; per-site rules; live update without reload |
| Tests | Unit: jsdom, 45 files / 770 tests (12 adapter capability skips). E2E: Selenium + headless Firefox, 59 suite files plus a 13-sandbox × 65-case generated matrix. Smoke: 16 checks (19 with Tridactyl) against the production zip |
| Lineage | Engine extracted from Tridactyl's `feature/vim-edit` branch; Docs key recipe adapted from Vim-For-Docs; both Apache-2.0 ([NOTICE.md](../NOTICE.md)) |
| Distribution | AMO listing; reviewer source archive because esbuild bundles the extension |

## 2. System context

Vimceratops is a single content script that runs in every frame of every page.
It has no server, no telemetry and no background process: everything happens
in page frames plus one options page, with `browser.storage.local` as the only
persistent state.

```mermaid
flowchart LR
    U(("User"))

    subgraph FF["Firefox 142+ (MV2)"]
        subgraph PAGE["Any web page, any frame"]
            ED["input / textarea / contenteditable<br/>rich editors in iframes and shadow roots"]
            CS["Vimceratops content script<br/>keys, modes, operators,<br/>surface drivers, badge"]
        end
        OPT["options.html<br/>settings form + playground"]
        ST[("browser.storage.local<br/>key: settings")]
        TRI["Tridactyl (optional host)<br/>page normal mode"]
    end

    AMO["addons.mozilla.org<br/>listing + reviewer source zip"]

    U -->|"types Vim keys into a field"| ED
    ED -->|"focus / keydown / selection"| CS
    CS -->|"moves selection, dispatches<br/>synthetic keys"| ED
    OPT -->|"saveSettings"| ST
    CS -->|"loads once, mirrors onChanged"| ST
    CS <-.->|"bindings / runbinding<br/>via browser.runtime.sendMessage"| TRI
    AMO -.->|"signed XPI"| FF
```

Two properties of this context shape everything else:

1. **The page owns its text.** The guest never mutates DOM text on its own
   account. It computes ranges and delegates the actual edit to the page (see
   [§3](#3-design-philosophy)), so framework models (ProseMirror, Slate, Quill)
   and the browser's native undo stay coherent.
2. **The keyboard is contested.** The page, Tridactyl and the guest all listen
   for keys. Activation, release and event-swallowing rules are therefore
   first-class design concerns, not afterthoughts.

## 3. Design philosophy

Six principles, visible as comments in the source and consistent throughout:

1. **Delegate, don't mutate.** The only write primitive for rich text is the
   DOM *selection*: commands select a range and then let the page apply the
   edit (synthetic key, `beforeinput`, `execCommand`, or a site hook). There is
   no engine-owned document model and no engine-owned undo stack.
2. **Quarantine site knowledge.** All site-specific behaviour lives behind the
   `SitePolicy` seam in `src/vim/sites/policies.ts`. Commands and the router stay
   site-agnostic; they call `siteXxx()` null-or-result hooks.
3. **Explicit command outcomes.** A command receives one `CommandContext`
   (editor, session, Vim state, count, arguments) and returns an `Outcome`
   carrying its register, clipboard copy and mode transition. The dispatch
   layer applies that outcome; there is no side metadata table.
4. **Guest, not owner.** The layer activates only while an editable field is
   focused, boots in insert mode, and releases the keyboard back to the page
   (and to Tridactyl) on demand. It never changes the page's focus without an
   edit to justify it.
5. **Minimal, honest surface.** Two permissions, no network access, no
   background script, no clipboard read. Cross-frame channels are documented as
   forgeable by page scripts and carry no privileged data.
6. **One editing-surface seam.** Commands consume snapshots and produce edit
   plans; drivers own the substrate. Where a lane is genuinely page-native
   (block-local motions, `selection.modify` visual moves, the visual edit
   family, and key-only Docs), the boundary is recorded in
   [EDITING_SURFACE_TARGET.md §5.1](EDITING_SURFACE_TARGET.md#the-native-channel-boundary-discovered-m3d-i-2026-12-12)
   rather than hidden inside command code. **As-built adoption is partial**:
   the adapter-v2 command layer now serves motions, `x`/`D`, put, visual
   mode, operators and find; search, history and some site recipes still use
   the transitional session/surface path. Finishing that migration is
   tracked in [REARCHITECTURE_PLAN.md](REARCHITECTURE_PLAN.md); new code
   should go through `src/editor/contract.ts` unless it is an explicit
   boundary entry.

## 4. Runtime architecture

### 4.1 Frame topology and cross-frame channels

One instance of the content script runs per frame (`all_frames: true`,
`document_start`). Frame roles come from `src/frame.ts`:

- `IS_TOP` — the top window (or the playground iframe, which behaves as one).
  Owns the shared UI surfaces: mode badge, keycast HUD, commandline prompt.
- `IS_OPTIONS` — the options page; its editors are marked
  `[data-vimceratops-editor]` and the guest ignores everything else.
- `IS_EMBEDDED` (`IS_OPTIONS || IS_PLAYGROUND`) — always allowed, regardless of
  site rules.

Child frames never render their own badge or prompt. They publish state to the
top frame over one in-page envelope (`src/overlay.ts`). Trust is directional:
the top accepts messages from a subordinate frame and never from itself; a
child accepts only messages whose source is the top frame. The playground uses
its own settings-preview channel and accepts only `window.parent`.

```mermaid
flowchart TB
    subgraph TOPF["Top frame — owns shared UI"]
        TG["guest instance<br/>parser + engine"]
        BADGE["mode badge<br/>#vimceratops-mode"]
        HUD["keycast HUD<br/>#vimceratops-keycast"]
        PROMPT["search prompt<br/>#vimceratops-commandline"]
    end

    subgraph CHILDF["Child frame — e.g. a Google Docs editing iframe"]
        CG["guest instance<br/>parser + engine"]
        RING["mode ring<br/>data-vimceratops-field-mode"]
        EDIT["editable element"]
    end

    EDIT -->|"focus / keys / selection"| TG
    EDIT -->|"focus / keys / selection"| CG
    CG -->|"publish ring colour locally"| RING
    CG -->|"postMessage: status (1 s heartbeat, 2.5 s TTL)"| BADGE
    CG -->|"postMessage: keycast + editor rect (viewport-clamped)"| HUD
    CG -->|"open — request a prompt"| PROMPT
    PROMPT -->|"ack / result"| CG
```

The heartbeat matters for invisible frames: on Google Docs the editing happens
in an accessibility iframe the user never sees, and the badge still shows
because the top frame keeps trusting published status for up to 2.5 s.

### 4.2 Activation and release lifecycle

`src/content.ts` wires the entry point; activation and release live in
`src/shell/lifecycle.ts`. The flow from injection to normal mode:

```mermaid
sequenceDiagram
    autonumber
    participant P as Page frame
    participant C as content.js (document_start)
    participant S as browser.storage.local
    participant UI as Badge / UI

    Note over C: capture listeners armed on document and window — handlers inert
    C->>S: get("settings")
    S-->>C: settings — settingsReady resolves
    Note over C: boot(): sync styles, activateIfFocused()
    P->>C: focusin / mousedown / keydown on an editable
    C->>C: editorTarget() resolves the editor (target.ts)
    C->>UI: activate — mode = insert, heartbeat on
    UI->>UI: render badge [insert]
    P->>C: Escape keydown
    C->>P: preventDefault + stopPropagation
    C->>UI: setMode("normal") — badge [normal]
    Note over C: Vim keys now drive the engine
    P->>C: Escape keydown (again)
    C->>P: blur the editor
    C->>C: releaseToHost() — optional Tridactyl unfocus
    C->>UI: deactivate — badge off, external keys cleared
```

Key rules embedded in this flow:

- **Nothing acts before `settingsReady`.** A denied site never flashes the
  badge, because every handler checks `ready && allowed()` first.
- **The guest always boots in insert mode.** Activation means the field is
  being typed in; normal mode is always one explicit `Escape` away (remappable
  via `settings.insertEscapeKey`, `<C-[>` always works).
- **Deactivate vs release.** A click on page chrome (buttons, menus, dialogs —
  the `UI_TARGETS` selector) *deactivates*: mode resets to insert, external
  bindings clear. A second `Escape` in normal mode (when
  `settings.escapeReleases`) *releases*: it blurs the editor first, then asks
  Tridactyl to run the user's `release` binding so the next key belongs to the
  host's normal mode.
- Focus leaving the tab/frame does **not** deactivate — the editor keeps its
  mode; the frame just stops advertising status (`window` blur clears the
  `focused` flag).

### 4.3 The key pipeline

Every editing key in every mode flows through `onKeyDown` in `src/content.ts`,
which delegates the grammar to the pure `src/shell/parser.ts`. The pipeline is
ordered so that other actors' claims on the key are respected:

```mermaid
flowchart TD
    KD["trusted keydown, capture phase"] --> HO{hostOwnsKeyboard?}
    HO -->|"yes — a Tridactyl binding is running"| SW["preventDefault blockable keys only,<br/>never stopPropagation — the host must see them"]
    SW --> X1(["key handled by host"])
    HO -->|"no"| CML{inside the commandline?}
    CML -->|yes| X2(["ignore — prompt owns it"])
    CML -->|no| RES["editorTarget(event.composedPath()[0])<br/>shadow-aware; selection fallback when already active"]
    RES -->|"null + UI target"| DEACT["deactivate()"]
    RES -->|"null"| X3(["key belongs to the page"])
    RES -->|"editor, not active"| ACT["activate(target) — insert mode"]
    RES -->|"editor, active"| DP{event.defaultPrevented?}
    DP -->|"yes"| X4(["the page or Tridactyl consumed it first<br/>— their binding wins"])
    DP -->|no| M{state.mode}
    M -->|insert| IESC{insert escape key?}
    IESC -->|yes| NORM["setMode(normal)"]
    IESC -->|no| X5(["typed normally; empty soft-line Enter<br/>may promote, else synthetic Enter redispatched"])
    M -->|char| CH["swallow; vim.char_apply codepoint<br/>or vim.char_cancel"]
    M -->|"normal / visual /<br/>visualline / operator"| CNT{count digit?}
    CNT -->|yes| ACC["accumulate into count, cap 1000,<br/>suffix shown in badge"]
    CNT -->|no| MT["matchKeymap(pending + token)"]
    MT -->|"exact"| DISP["dispatchExstr(command, count)"]
    MT -->|"prefix"| PEND["pending = sequence,<br/>1 s timeout resets"]
    MT -->|"neither"| UNM["reset pending; operator_cancel in operator mode;<br/>swallow editing keys only if blockUnmapped"]
    DISP --> RTR["router.ts: composite / mode / prompt_search /<br/>tridactyl.runbinding / vim.* lookup + Outcome"]
```

Details worth knowing:

- **Swallow discipline** (`swallow()`): `preventDefault()` +
  `stopPropagation()`, but *never* `stopImmediatePropagation` — extension
  listener order is unspecified and Tridactyl's window listener must still
  observe keys. A second `keypress` net keeps unmapped printable keys from
  reaching the page in normal mode.
- **`event.defaultPrevented` is honoured.** If Tridactyl or the page already
  consumed a key, their binding wins. Coexistence is cooperative, not
  adversarial.
- **Prefix matching** (`src/keymap.ts`) is a linear scan over tokenised maps —
  fine at this scale; pending keys time out after 1 s.
- **Keymaps are layered** (`src/keymaps.ts`): defaults per mode (normal from
  `keymaps.ts`, visual/operator/etc. from `src/vim/modes.ts`) → user overrides
  from settings (`keymaps`, validated against command-shape regexes) →
  Tridactyl external bindings appended *last*, so an external exact binding
  overrides a guest exact binding.
- After an unmatched `Shift`+arrow/Home/End selection key, a `setTimeout(0)`
  check enters visual mode on the browser's native selection extension.
- Alt/Meta chords are always left to the browser; counts start with `[1-9]`
  and cap at 1000.
- Command dispatch builds one `CommandContext` per call and applies the
  returned `Outcome`: the register, an optional clipboard copy and a mode
  transition. Counts are passed to the command, which owns its repetition.
  Clipboard, badge rendering and test-hook writes go through the
  `RouterEffects` adapter, so the dispatch pipeline is testable without the
  browser APIs.

### 4.4 Editor targeting

`src/target.ts` decides what counts as "the editor":

1. `deepActiveElement()` descends same-origin iframes;
   `deepElement()` descends shadow roots via Firefox's
   `openOrClosedShadowRoot` (key events inside a shadow tree retarget to the
   host).
2. Editable leaf → return its **editing host** ("A key event can target a
   block inside one editable host (Notion). The command surface belongs to the
   editable host, not the block.").
3. **Sensitive-field exclusion** (bypassable only via
   `settings.includeSensitiveFields`): `type=password` always;
   autocomplete hints matching `cc-…`, `current-password`, `new-password`;
   name/id/aria-label matching password/CVV/card-number patterns.
4. Not editable and no editing-host ancestor → null. `<body>` targets are
   explicitly null so a released key is not handed straight back to the editor.
5. **Selection fallback** (the Notion case): when the frame is already active
   and the event target is not page chrome, the caret may live in a block while
   `document.activeElement` is an overlay — the document selection's editing
   host resolves the real editor. The flag is *off* for focus/mouse paths so
   clicking the page never resolves back into the editor the user just left.

Cross-origin iframes are not descended — their own content script instance
handles them (`all_frames: true`).

### 4.5 The engine

The engine (`src/vim/`, extracted from Tridactyl) is the largest part of the
codebase: 7,906 lines of commands and DOM algorithms plus a 2,245-line
editing-surface layer. Its shape:

| Module | Lines | Role |
| --- | --- | --- |
| `dom/model.ts` | 1049 | Block model, caret mapping and block-local motion targets |
| `text.ts` | 563 | **Pure** string/offset Vim algorithms — no DOM at all |
| `sites/policies.ts` | 539 | Site policies: match predicates, unit walk, edit hooks, settle |
| `visual/edits.ts` | 528 | Visual delete/yank/change/deselect/put and linewise variants |
| `dom/keys.ts` | 524 | Synthetic key/beforeinput dispatch, settle signal, rich delete cascade |
| `put.ts` | 485 | `o`/`O` open-line and `p`/`P` put |
| `visual/objects.ts` | 468 | Code spans, paragraphs, words and quote/paren objects |
| `edit.ts` | 409 | `x`, `D`, `dd`, `cc` |
| `motion.ts` | 384 | Normal-mode caret motions |
| `operator.ts` | 355 | Pending d/c/y operator state machine |
| `search.ts` | 298 | Literal `/` `?` `n` `N` `*` `#` search with wrapscan |
| `find.ts` | 296 | `f`/`t`/`F`/`T`, `;`/`,`, `r` — the one-char capture family |
| `visual/line.ts` | 295 | Visual-line state, rendering and line motions |
| `commands.ts` | 287 | The `vimCommands` registry: command-layer entries over the engine |
| `editor_session.ts` | 188 | Command-scoped surface/policy resolution |
| `history.ts` | 179 | Native undo/redo + restored-selection guard |
| `soft_line.ts` | 177 | Promote an empty soft line to a block boundary |
| `visual.ts` | 171 | Visual motion orchestration + the public visual barrel |
| `modes.ts` | 165 | Key policy + default visual/operator/char maps |
| `visual/selection.ts` | 133 | Pure snapshot/selection math for visual mode |
| `indent.ts` | 127 | `>>`/`<<` and visual `>`/`<` |
| `reveal.ts` | 98 | Keep the caret and matches scrolled into view |
| `sites/keys.ts` | 82 | Neutral semantic-key vocabulary and generic key table |
| `yank.ts` | 60 | `Y` register text |
| `native_lane.ts` | 43 | Key-only mirror decision + `applyToElem` plumbing |
| `visual/mirror.ts` | 27 | Key-only mirror selection extension |
| `caret.ts` | 19 | Input caret helpers |
| `dom.ts` | 14 | Compatibility barrel; source modules use the narrow files |

The editing-surface layer under `src/vim/surface/` is separate from the engine
commands and serves every substrate:

| Module | Lines | Role |
| --- | --- | --- |
| `contract.ts` | 133 | `EditingSurface`, `Snapshot`, `EditPlan`, `ApplyResult`, `SurfaceCapabilities` |
| `resolver.ts` | 60 | Driver ordering and fail-closed resolution |
| `textspans.ts` | 38 | Shared block/line math for string-backed surfaces |
| `drivers/flat.ts` | 329 | `input`/`textarea` value + selection; terminal execCommand history |
| `drivers/dom.ts` | 690 | Contenteditable through the block model and the page-first write cascade |
| `drivers/ace.ts` | 443 | Ace's session/selection through the page-realm bridge |
| `testing/fake.ts` | 417 | In-memory surface and probe used as the executable spec |
| `testing/driver_probes.ts` | 135 | Test-only probes for FlatSurface/DomSurface |

#### Document model

There is no persistent abstract document. Two on-demand projections:

- **Plain fields** (`input`/`textarea`): the model is `element.value` as a
  string with integer offsets. All the hard algorithms (word/WORD targets,
  bracket and quote pairs, find, search wrapscan, paragraph bounds) live in
  `text.ts`, pure and DOM-free, and are applied via `setSelectionRange`.
  Non-text inputs (`email`, `number`) are temporarily retyped by
  `applyToElem` so the selection API works.
- **Contenteditable**: the "block model" in `dom/model.ts`, rebuilt per command.
  `editorBlocks` finds leaf blocks (`p, h1..h6, div, li, pre, blockquote`),
  `buildBlockText` makes one TreeWalker pass per block producing text plus
  segments that map text offsets back to DOM nodes. Caret state is
  `BlockCaretModel { block, text, textOffset, focusNode, focusOffset }`; a
  whole-editor `EditorText` projection exists only for the few cross-block
  semantics (matching `%`, quote/paren pairs, search).

All element predicates are deliberately realm-safe (no `instanceof` — elements
from another frame's realm fail it).

#### Modes and transitions

Six modes, held in a single global `state` (`src/state.ts`) — one
operator-pending editor at a time, by design:

```mermaid
stateDiagram-v2
    [*] --> insert: activate / deactivate
    insert --> normal: Escape — the insertEscapeKey
    normal --> insert: i / a / o / O
    normal --> operator: d / c / y
    operator --> normal: y or d outcome, Escape, failed motion
    operator --> insert: c outcome
    operator --> char: f / t / F / T
    normal --> visual: v
    normal --> visualline: V
    visual --> visualline: V
    visualline --> visual: v
    visual --> normal: d / c / y / Escape
    visualline --> normal: d / c / y / Escape
    normal --> char: f / t / F / T / r
    visual --> char: f / t / F / T
    char --> normal: char applied or cancelled
```

All transitions funnel through `router.setMode`, which enforces cancellation
hygiene: leaving `operator` cancels the pending operator (unless heading into
`char` for `dfx`), leaving `char` cancels the capture — "`d f Escape` must
leave neither the capture nor the operator armed."

#### Operator composition

Operators never compute ranges themselves. A motion or text object *selects a
range* using the visual-mode machinery, and the operator consumes what is
selected:

```mermaid
flowchart TD
    OP["normal mode: d / c / y, optionally counted<br/>(2dw and d2w both work — counts multiply)"] --> ARM["operator_start arms pending state<br/>mode = operator"]
    ARM --> KEY["operator-mode key"]
    KEY -->|"motion: w, }, j, gg …"| MO["operator_apply motion —<br/>extend selection from caret, anchor fixed"]
    KEY -->|"text object: iw, a(, ip …"| TO["operator_apply via the visual text-object finders"]
    KEY -->|"dd / cc / yy"| LN["linewise: whole line(s) deleted in one edit<br/>so undo is one step"]
    KEY -->|"f / t / F / T"| CH["char mode captures the char,<br/>findOperatorRange selects to it"]
    KEY -->|"Escape / unmapped"| CAN["operator_cancel — back to normal"]
    MO --> APPLY["applyOperatorSelection"]
    TO --> APPLY
    LN --> APPLY
    CH --> APPLY
    APPLY -->|"y"| YK["yank: unnamed register + system clipboard,<br/>restore caret, mode = normal"]
    APPLY -->|"d"| DL["delete: unnamed register only, mode = normal"]
    APPLY -->|"c"| CHG["delete then insert at range start, mode = insert"]
```

The command's `Outcome` drives the transition: a delete fills the register
without touching the clipboard; an operator result is yanked and the mode
follows the operator (insert for `c`, normal otherwise).

#### The edit delegation cascade

This is the design's defining trait. To delete or insert, the engine selects
the range and then offers the edit to whoever wants to own it:

```mermaid
flowchart TD
    CMD["engine command computes a range<br/>block model or value offsets"] --> SEL["apply the DOM selection to that range"]
    SEL --> SITE{"site policy hook?"}
    SITE -->|"jira / notion / docs / ace"| SH["site key or hook:<br/>chord, menu click, insert channel"]
    SITE -->|generic| SK{"page consumes a synthetic key?"}
    SK -->|yes| SYN["dispatchSyntheticKey in the page realm<br/>full keydown / keypress / keyup with legacy keyCodes"]
    SK -->|no| BI["dispatchSyntheticBeforeInput<br/>Slate-like models"]
    BI -->|"still no change"| EC["document.execCommand fallback"]
    SH --> M["the page / framework applies the edit<br/>in its own model"]
    SYN --> M
    EC --> M
    M --> UND["the page's own undo stack records one step"]
    SEL -.->|"removed text on the way"| REG["unnamed register<br/>+ clipboard only for explicit yanks"]
```

Consequences: framework models stay authoritative, native undo gets one step
per edit, and the guest never corrupts a page. The synthetic-key dispatcher
lives in `dom/keys.ts` and stays site-neutral; it runs in the **page realm** via
`wrappedJSObject`/`eval` so page handlers (`Notion`'s full-event-shape checks,
Jira's ProseMirror keymap) accept the events.

#### Undo/redo and history

`src/vim/history.ts` has no engine undo stack — the cascade above means the
page's history already records every edit. `historyCommand` offers, in order:
a site hook (Jira/Notion chords, Docs menu clicks) → the browser's own chord
(`Ctrl+Z` / `Ctrl+Shift+Z` / `Ctrl+Y`, detecting consumption via
`defaultPrevented` or an `innerHTML` change) → `execCommand`. The hard part is
selection restoration: Firefox restores the selection that preceded an undone
edit — since the guest's deletes select their range first, undo returns with
the text *selected*, which would poison the next `d`. A
`guardRestoredSelection` collapses it and keeps watching `selectionchange`
for 1 s, cancelled by any trusted key or click. Only normal mode enforces it;
visual/insert selections are the user's.

#### Search and find

- `search.ts` is literal substring matching (no regex) with Vim wrapscan,
  forward and backward, over the whole-editor text for rich fields. `n`
  repeats the remembered direction; `N` flips it without rewriting the
  memory. `*`/`#` search the word under the caret as a plain substring.
- `find.ts` is the one-character family `f`/`t`/`F`/`T` plus `;`/`,`/`r`,
  implemented as a `char` mode that captures one key and either moves the caret
  or (when an operator is armed) selects `findOperatorRange`.
- Both pin their results: `pinPromptMatch` re-asserts a prompted-search match
  for 250 ms against editors (Jira) that synchronise selection on refocus;
  `reveal.ts` scrolls moved carets and matches into view, because
  programmatically moving a selection never scrolls.

#### Registers

One unnamed register: `Register { text, linewise }` in `state.register`.
Deletes and changes fill it without touching the system clipboard; explicit
yanks also copy to the clipboard. `p`/`P` paste the register; named registers
and marks are explicitly out of scope.

#### The editing surface

> **Migration in progress.** `src/editor/` now contains the adapter-v2
> contract (Vim verbs instead of offsets), the shared line model, the
> in-memory fake and a flat adapter, with a shared conformance suite. It is
> not wired into the runtime yet; the surface below remains the production
> path until the command families migrate. See
> [REARCHITECTURE_PLAN.md](REARCHITECTURE_PLAN.md), Phase 3.

The surface is the seam between the engine and the substrate. It exists because
the same Vim command must work on three very different editors:

| Substrate | Driver | Reads | Writes |
| --- | --- | --- | --- |
| `input` / `textarea` | `FlatSurface` | `value` + `selectionStart/End` | `execCommand("insertText")`, with a value splice + `input` event fallback |
| `contenteditable` | `DomSurface` | the block model (`dom/model.ts`) | the page-first cascade: site hook → synthetic key → `beforeinput` → `execCommand` |
| Ace | `AceSurface` | Ace `session` / `selection` over the page-realm bridge | `session` range replacement inside Ace's own undo manager |

```mermaid
flowchart LR
    CMD["engine command"] --> SNAP["surface.snapshot()"]
    SNAP -->|"caretBlock"| HOT["one O(block) read"]
    SNAP -->|"text() / lines() / units()"| LAZY["memoised whole-editor pass"]
    CMD -->|"apply(EditPlan)"| DRV["selected driver"]
    DRV --> FLAT["value + setSelectionRange"]
    DRV --> DOM["Selection + page-first cascade"]
    DRV --> ACE["Ace session.replace"]
```

**Contract.** `EditingSurface` exposes one immutable read per command
(`snapshot()`), one undo-grouped edit (`apply(plan)`), a direction-aware
`setSelection`, an optional block-local `setCaretInBlock` for the hot path, and
the terminal `focus`/`reveal`/`undo`/`redo`/`transaction` methods. Offsets are
UTF-16 code units everywhere, matching `selectionStart`, `text.ts` and CM6. A
`BlockRef` is opaque to the engine: only the driver that produced it interprets
it. `apply` returns `{ applied: true, version, settled? }` or
`{ applied: false, reason: "stale" | "unsupported" | "rejected" }`, so every
layer can decline instead of guessing.

**Lazy snapshot.** The caret's block is materialised eagerly (the O(block) hot
path); `text()`, `lines()` and `units()` memoise one whole-editor projection on
first access. The engine touches those only for cross-block semantics such as
search, `%` and quote/paren matching. This is the C2 invariant from
[EDITING_SURFACE_TARGET.md §3](EDITING_SURFACE_TARGET.md#c2-the-universal-snapshot-prices-the-dom-substrate-by-the-model-substrates-economics):
a block-local motion must not pay a whole-editor TreeWalker pass.

**Resolution.** `src/vim/surface/resolver.ts` tries model drivers first, then
the substrate drivers, and falls back to `flatSurfaceFor`. A throwing driver
declines rather than escaping into the key loop. `flatSurfaceFor` structurally
refuses a key-only site profile and a `.ace_editor` mirror, so a code editor
whose model cannot be reached declines instead of editing its windowed
textarea. `DomSurface` refuses a caret the block model cannot read.

**Lifecycle.** Flat and DOM surfaces are constructed per call; the engine's
commands read the element afresh, so there is no per-element cache to
invalidate. `AceSurface` is cached per textarea in a `WeakMap` and dropped on
any page-realm failure. This is a deliberate divergence from the target
design's per-element cache (§4.6 there); replacing it with a command-scoped
session is the first workstream in
[IMPLEMENTATION_PLAN.md](IMPLEMENTATION_PLAN.md).

**What flows through it.** All flat and all Ace reads and writes; the DOM's
contract-shaped reads (search's whole-document lane, find's DOM move) and
writes (`x`, `D`, `dd`, `cc`, charwise `o`/`O`/`p`/`P`, and the terminal
history step). The remaining DOM lanes are **native channels by design**, not
unfinished migrations:

1. block-local motions (`vim_motion`, `moveWordStart`) in `BlockPoint` space;
2. browser visual char/line moves (`selection.modify`);
3. block-local word objects and element-level ranges (code spans, paragraphs);
4. page-native key recipes (`openLine`, linewise put, `dd`'s whole-block path,
   the history cascade, `indent`'s Tab/Shift-Tab, `soft_line`'s Enter
   promotion, and all of Docs);
5. the visual edit family and operator application, which operate on live DOM
   selections.

See
[EDITING_SURFACE_TARGET.md §5.1](EDITING_SURFACE_TARGET.md#the-native-channel-boundary-discovered-m3d-i-2026-12-12)
for the reasoning behind each entry.

**As-built gap.** The surface is now the resolution point, but command bodies
still choose between rich, flat and key-only arms. After WS1 and WS2,
`surfaceFor` appears only inside `editor_session.ts`, every command resolves
through `sessionFor`, and the key-only decision and mirror plumbing live in
`session.keyOnly` / `native_lane.ts`. `isContentEditable` still appears ~67
times in `src/vim/`; `applyToElem` is down to two command call sites (the
operator's flat selection restore), and eight key-only checks remain for
selection shape in `visual.ts`/`soft_line.ts`. The surface migration made every
**cascade-shaped write channel** surface-served, but the command-level
substrate branches for rich/flat editors remain the main abstraction debt,
tracked in [IMPLEMENTATION_PLAN.md](IMPLEMENTATION_PLAN.md).

### 4.6 Site policies

The `SitePolicy` seam (`src/vim/sites/policies.ts`) quarantines all site knowledge.
There are three policies; Ace is no longer one of them — its model driver owns
that surface, and the flat driver refuses the mirror structurally.

| Policy | Match | What it does |
| --- | --- | --- |
| `jira` | `.ProseMirror` on `atlassian.net` | Redo via Jira's own `Ctrl+Y` chord; history hook bypasses `execCommand` |
| `notion` | `[data-block-id]` | `settleMs: 80` (edits apply after the event returns); editing `units` per block for paragraph/document motions and whole-document visual-line; boundary keys (`j`/`k` via ArrowUp/Down preserve the column); `deleteLine` clears the block then Backspace so the page removes it |
| `docs` | `.docs-texteventtarget-iframe` | **key-only**: the accessibility mirror only accepts native keys; Home/End, newline, page-turn open-line recipe; insert/replace via the `beforeinput` DataTransfer channel; undo/redo via the Edit menu clicks. Adapted from Vim-For-Docs |

`keyOnly: true` means the DOM model is unusable and native keys are the only
channel. Docs is the sole member: its accessibility mirror is a window, not the
document, so it has no surface. The session's `nativeKey` lane serves those
targets; the router's `nativeFallbacks` table calls it. The per-site
`openLineNewline` override (soft Shift+Enter vs paragraph Enter) resolves
through the settings rules; the global default is `soft` because chat
composers send on Enter.

`sites/policies.ts` carries the unit walk for Notion-shaped multi-root
editors, the edit hooks and the settle policy; the generic semantic-key table
lives in `sites/keys.ts`. The C1
goal of one page-truth mechanism holds because no second `SurfaceProfile`
vocabulary was introduced
([EDITING_SURFACE_TARGET.md §4.5](EDITING_SURFACE_TARGET.md#45-what-sitests-became)).
Narrowing the module's public surface is tracked in
[IMPLEMENTATION_PLAN.md](IMPLEMENTATION_PLAN.md).

### 4.7 UI layer

All UI is injected DOM with inline styles and maximal z-index, never touching
the page's own stylesheets except through opt-in channels:

| Surface | Module | Notes |
| --- | --- | --- |
| Mode badge | `ui.ts`, `badge.ts` | `#vimceratops-mode`, fixed corner per `badgePosition`, inline-styled, hover-to-hide; shows mode + pending keys/count suffix (`badgeShowSuffix`); when disabled it stays in the DOM with `display:none !important` so custom CSS cannot resurrect it |
| Keycast HUD | `keycast.ts` | `#vimceratops-keycast`, last ≤8 keys with decay, plus human-readable action labels (`describeCommand`); child frames publish keys + editor rect, the top frame translates the rect through the iframe and clips to the viewport |
| Overlay channel | `overlay.ts` | One child↔top envelope for badge status, keycast and prompt open/ack/result; one trust rule and one 2.5 s external TTL |
| Focus ring | `style.ts` | 2px mode-coloured outline on the focused editor via `html[data-vimceratops-field-mode]` CSS; dashed in `operator`/`char` modes ("waiting for the next key") |
| Custom CSS | `style.ts` | User stylesheet (≤256 KB) injected as a text node, layered after the ring so user rules win; the badge uses inline styles so overrides need `!important` |
| Notice toast | `ui.notice` | One-time host notices, separate from the badge |
| Theme | `theme.ts` | Per-mode colours: insert green `#40a02b`, normal blue `#1e66f5`, visual purple `#8839ef`, operator/char orange `#df8e1d`, with automatic text-contrast |

### 4.8 The commandline prompt

`/` and `?` map to `prompt_search`, which opens a one-shot prompt **in the
top frame** even when the editor lives in a child frame:

```mermaid
sequenceDiagram
    autonumber
    participant CH as Child frame (editor)
    participant T as Top frame (prompt)

    Note over CH: router snapshots the editor selection,<br/>installs the focus guard, sets the open marker
    CH->>T: overlay prompt-open — id, prompt "/" or "?"
    alt top frame acks within 500 ms
        T-->>CH: ack (replied through the same WindowProxy)
        T->>T: render prompt + input, focus it
        T-->>CH: result — query string or null
        Note over CH: clear open marker first, then restore<br/>focus + selection and run vim.search
    else no ack (privileged top frame, e.g. PDF viewer)
        CH->>CH: fall back to a local prompt in this frame
    end
```

Two subtleties:

- **The page-realm focus guard** (`ensureFocusGuard`) monkey-patches
  `HTMLElement.prototype.focus` in the page realm (the extension's only
  executed page code) and refuses focus calls while
  `data-vimceratops-commandline-open` is set — Jira's ProseMirror calls
  `editor.focus()` from its own transaction handlers and would otherwise steal
  the caret out of an open prompt. Installed eagerly at startup because page
  scripts may capture the original `focus`.
- The overlay channel is documented as **forgeable**: it lives in the page's
  window, so it must not carry privileged data. The shared subscriber enforces
  the trust rule (top accepts a subordinate source, a child accepts only
  `window.top`), and the prompt replies through the same `WindowProxy`.

### 4.9 Settings, options page and playground

`src/settings.ts` defines the typed schema, defaults, sanitising (unknown or
invalid keys keep their current value — new defaults reach existing users) and
per-site rules (host, `*.subdomain` suffix, or `/regex/`, **first match
wins**; a pasted URL is reduced to its hostname). The runtime model is a
synchronous in-memory copy: loaded once at start (`settingsReady`), mirrored
back through `storage.onChanged`, written by `saveSettings` under the single
`"settings"` key.

The options page (`src/options.ts`, plain DOM, no framework) is the only
writer. Live tabs pick up changes without a reload via the storage listener.
Keymap overrides are validated against command-shape regexes (`mode …`,
`prompt_search …`, `vim.…`, `tridactyl.runbinding …`, `composite`); an empty
command removes a mapping.

The **playground** is a separate preview channel: the options page embeds
`playground.html?playground=1` and pushes *unsaved* form state over
`postMessage` (`__vimceratopsPlayground: "settings"`, accepted only from
`window.parent`). It never touches storage.

### 4.10 The Tridactyl host interface

The optional protocol is key-only and per-client; the full contract is in
[TRIDACTYL_INTERFACE.md](TRIDACTYL_INTERFACE.md). Vimceratops is the *guest*;
Tridactyl exposes only a small key-invocation surface:

```mermaid
sequenceDiagram
    autonumber
    participant G as Guest (Vimceratops)
    participant H as Tridactyl background
    participant CFG as User config in Tridactyl

    Note over G,H: on editor activation
    G->>H: bindings [normal, visual, visualline]
    H->>CFG: resolve external* maps for this client id
    CFG-->>H: canonical keys only
    H-->>G: {ok, bindings per context}
    Note over G: merge each key into the guest maps as<br/>tridactyl.runbinding context key

    Note over G,H: user presses an external key, e.g. visual f = hint
    G->>G: snapshot selection + visible dialogs,<br/>set hostOwnsKeyboard — parser suspended
    G->>H: runbinding [visual, f] — no timeout, awaited
    H->>CFG: acceptExCmd — the user's hint binding
    CFG-->>H: completes
    H-->>G: {ok, handled}
    alt focus moved to a dialog or another editor
        G->>G: deactivate — the page keeps the keyboard
    else editor still there
        G->>G: restore focus, selection with direction, mode
    end
    Note over G: release path: blur first, then best-effort<br/>runbinding host release (500 ms timeout)
```

Design points: discovery fetches only *keys* (commands stay in Tridactyl);
the bind is the grant (maps are namespaced `external<context>@<client-id>maps`
keyed by Vimceratops's permanent extension ID); the reserved `host` context is
never merged into the guest maps; a modal-opening action stands down instead
of restoring, so the modal keeps the keyboard. Cross-origin iframes cannot use
the interface (Tridactyl's controller is top-frame-only), and the guest falls
back to plain blur if no host answers.

### 4.11 Trust boundaries

| Boundary | Mechanism | Stance |
| --- | --- | --- |
| Page scripts ↔ guest UI channels | one `__vimceratopsOverlay` envelope | Documented as observable/forgeable; carries no privileged data; the top accepts subordinate sources, a child accepts only `window.top` |
| Page realm | One `focus` monkey-patch + synthetic-key dispatchers | Executed page code is limited, marked and inert without the open marker |
| Tridactyl channel | `browser.runtime.sendMessage` | Only privileged channel; versioned, shape-checked envelopes; no command text or code paths cross it |
| Clipboard | `clipboardWrite` only | Yanks write; nothing reads |
| Fields | Targeting rules | Password/payment/autocomplete-hinted fields excluded by default |
| Data | Manifest | No network access at all; `data_collection_permissions: ["none"]` |

## 5. Design invariants

The contracts that keep ~15.7k lines coherent — breaking one of these should be
a deliberate decision:

1. **The page's model is the source of truth.** Edits are delegated; there is
   no shadow document, no engine undo stack. Anything that mutates text
   directly is a bug.
2. **Selection is the write primitive.** Commands compute ranges (pure
   `text.ts` + the caret-block snapshot) and delegate mutation through
   `EditingSurface.apply`; the recorded native lanes select and dispatch page
   keys directly.
3. **The command outcome is the contract.** A command returns its register,
   clipboard intent and mode transition in band; the dispatch layer applies
   it and knows nothing about individual commands.
4. **Site knowledge lives only in `sites/policies.ts`.** The router knows
   `meta.native`; the session decides whether the target is key-only and runs
   the recipe; commands call null-or-result `siteXxx()` hooks.
5. **`text.ts` is pure.** No DOM in it; both the input path and the block
   model consume the same algorithms.
6. **Other key listeners are respected.** `defaultPrevented` short-circuits
   the pipeline; `swallow` never uses `stopImmediatePropagation`; the host
   always sees keys while `hostOwnsKeyboard`.
7. **One operator, one mode, globally.** `state` is module-level; only one
   editor can be operator-pending at a time. Multi-frame Vim state is
   deliberately out of scope.
8. **Production carries no test code.** The `./testhook` import resolves to a
   no-op in release builds; the test build adds its own harness files.
9. **Substrates are mediated by the editing surface.** New read/write paths go
   through `EditingSurface`; native channels are explicit, listed boundary
   entries. Command-level substrate branches are debt, not precedent.

## 6. Build system

`build.mjs` is a small esbuild wrapper driven by environment variables, plus
manifest/icon copying. Production and test builds differ in exactly four
places:

```mermaid
flowchart LR
    SRC["src/*.ts<br/>entry: content.ts + options.ts"] --> B{"build.mjs<br/>VIM_EXTENSION_TEST?"}
    B -->|"false — production"| PROD["build/<br/>sourcemap off, testhook -> no-op,<br/>manifest untouched"]
    B -->|"true — e2e"| TEST["build-test/<br/>sourcemap on, real testhook,<br/>+ background script,<br/>+ test.html / test.js,<br/>storage permission ensured"]
    PROD -->|zip| XPI["artifacts/vimceratops-x.y.z.zip<br/>the shipped XPI"]
    TEST -->|zip| TZIP["artifacts-test/*.zip<br/>e2e input"]
    XPI --> SRCZIP["scripts/package-source.mjs<br/>reviewer source archive,<br/>refuses a dirty tree"]
    XPI --> SMOKE["tests/smoke.cjs<br/>fresh-profile install"]
    TZIP --> E2E["jest e2e suite"]
    SRCZIP --> AMO["AMO review"]
```

Notable:

- The `productionTesthook` esbuild plugin rewrites `./testhook` imports to a
  small no-op module, so the shipped bundle has no test code and no
  test-storage references. A compile-time `__VIM_EXTENSION_TEST__` constant
  (esbuild `define`) gates the remaining in-file test hooks.
- Release builds are deliberately source-map-free; `build:dev` and `--watch`
  turn maps back on.
- Version bumps must stay in sync across `package.json`,
  `extension/manifest.json` and `amo/metadata.json`
  ([RELEASING.md](RELEASING.md)); the `.opencode/skills/amo-release` skill
  automates the checklist.

## 7. Test architecture

### 7.1 Three tiers

Testing is layered so that most defects die cheaply, while the expensive
browser tier protects exactly what jsdom cannot:

```mermaid
flowchart TB
    subgraph T1["Tier 1 — unit, npm test"]
        UT["jsdom, 45 files / 770 tests<br/>engine + guest layer + surface/adapter conformance,<br/>execCommand and Selection.modify shims"]
        GATE["tests/matrix_coverage.test.ts<br/>coverage gate, browser-free"]
    end
    subgraph T2["Tier 2 — e2e matrix, npm run test:e2e"]
        SBX["13 editor sandboxes<br/>esbuild IIFE bundles"]
        HAR["harness page test.html<br/>window.tri + storage config shim"]
        MX["59 Jest files via Selenium:<br/>~680 generated matrix tests<br/>+ behaviour suites + model assertions"]
    end
    subgraph T3["Tier 3 — smoke, npm run e2e"]
        SM["16 checks (19 with Tridactyl)<br/>production zip, fresh profile,<br/>real WebDriver keys"]
    end
    SRC["src/ + extension/"] --> UT
    SRC --> GATE
    SRC -->|"build:test"| T2
    SBX --> MX
    HAR --> MX
    SRC -->|"package:release"| SM
```

| Tier | Command | Runner | Artifact under test | Scope |
| --- | --- | --- | --- | --- |
| Unit | `npm test` | Jest + jsdom, `jest.config.cjs`, `--runInBand` | `src/*` imported directly | Engine algorithms, keymap/router semantics, settings sanitising, target resolution, site policies, badge/keycast/style logic, and the coverage gate |
| E2E | `npm run test:e2e` | Jest + Selenium (`jest.config.e2e.cjs`) via `scripts/e2e-run.mjs` | The **test build** zipped from `build-test/` | Real Firefox: the full editor matrix, cross-frame commandline, iframes/shadow DOM, settings, Tridactyl transport |
| Smoke | `npm run e2e` | `tests/smoke.cjs` (plain Node) | The **production zip** | What actually ships: install in a fresh profile, badge lifecycle, edits, password exclusion, Notion-like blocks, release; optionally with a real Tridactyl installed |

### 7.2 Unit tier (jsdom)

`jest.config.cjs` matches `tests/**/*.test.ts` with ts-jest (inline tsconfig,
no repo-wide overrides). The design problem of testing a delegate-everything
engine in jsdom ("jsdom has no editing commands, and the Vim layer deliberately
delegates every text change to the page") is solved by
`tests/test_helpers.ts`:

- `installExecCommand(doc)` — a `jest.fn()` mock of `insertText`, `delete`,
  `insertParagraph`, `insertLineBreak` against the focused field or document
  selection, so tests both drive and assert the delegation calls;
- `installSelectionModify()` — jsdom lacks `Selection.modify`; the shim covers
  the character-motion subset (real-browser motion is e2e's job);
- `installContentEditable()` — jsdom does not compute `isContentEditable`;
- `textarea(...)`, `rich(markup)`, `caretAt(...)` — focused-editor factories.

Suites pick only the shims they need. The **surface conformance suite** is the
executable spec for the editing-surface contract: `tests/surface_conformance.ts`
runs the same driver-agnostic cases, and `surface_fake`, `surface_flat`,
`surface_dom` and `surface_ace` point them at each driver; `surface_writes` adds
the `apply`/undo conformance. The fake surface is a real in-memory
implementation, so the engine's snapshot and edit-plan semantics are tested
without a browser or a DOM.

Other notable suites: `tridactylrc.test.ts` parses `contrib/tridactylrc` and
asserts every external bind uses the manifest client ID;
`matrix_coverage.test.ts` (below) fails CI on unexplained e2e coverage gaps
*without a browser*.

### 7.3 E2E tier (Selenium)

The suite was ported from the author's Tridactyl fork; all 59 files are named
`*.local.test.ts` to mark them as **Vimceratops-local guards**, not candidates
for upstream contribution. The Tridactyl vocabulary survives deliberately
(`tri.config`, `inputmaps`, mode names) and is translated by the session layer.

**Test extension build.** `npm run build:test` produces a build that differs
from production exactly as in [§6](#6-build-system): it adds
`test-background.js` (opens the harness tab on install/startup),
`test.html`/`test.js`, and sourcemaps. `npm run zip:test` zips it into
`artifacts-test/`.

**The harness page** (`extension/test.html` + `test.js`) provides
`window.tri`, a small Tridactyl-compatible API over
`browser.storage.local`:

| API | Effect |
| --- | --- |
| `tri.config.set("inputmaps" \| "imaps", key, cmd)` | Merges into the `__vimceratopsTestConfig` object |
| `tri.config.clear()` | Removes test config and the `settings` key |
| `tri.settings.set/get/clear` | Writes the real `"settings"` key |
| `tri.excmds.yank(text)` / `getclip()` | Storage-backed clipboard stand-in (`__vimceratopsTestClip`) |

The config side is read by `src/testhook.ts` **in every frame** — that is what
lets an editor inside an iframe see the same maps as the top frame. It
translates the POC vocabulary (`mode input` → `mode normal`, etc.), resets and
applies the keymaps, and sets `data-vimceratopsTestReady="1"` on `<html>`
once the config is applied. The content-script boot additionally calls
`testhook.markReady()` after `settingsReady`, and when both halves are done
the document carries `data-vimceratopsGuestReady="1"`. That is the signal the
session and the suite helpers wait for before sending F8 (`sendF8()` in
`e2e/utils.ts`, or `EditorSession.press()`); before it, a key is silently
dropped. Every suite binds `<F8>` to `mode input` (Tridactyl-POC
for the guest's normal mode) and the session's `waitForMode("input")`
translates it.

**Browser pooling.** Starting Firefox + installing the add-on costs ~2.5 s;
running a test body in an existing session costs ~0.3 s. `e2e/utils.ts` keeps
one driver per Jest worker; `e2e/setup.ts`'s `afterAll` is the leak safety
net. `EditorSession` (`e2e/editor_session.ts`) wraps the per-file lifecycle:
`config()` binds via the harness, `settings(patch)` writes the settings key
*before* navigation so the content script boots with it, `open(url)` waits for
`vimceratopsGuestReady`, clicks the editor, sends `F8`, and exposes
`press/pressWithPause` (80 ms pause where a prefix must parse before the next
key), `waitForMode`, `waitForText`, and sandbox model readers.

**Orchestration.** `scripts/e2e-run.mjs` splits the expensive dimension from
the rest:

```mermaid
flowchart TB
    RUN["scripts/e2e-run.mjs"] --> SH["E2E_SHARDS=5 (default) matrix shards<br/>jest --runInBand -t '^(slate|docs) matrix:' …"]
    RUN --> NM["sandbox non-matrix tests<br/>jest -t '^(?!.* matrix:)'"]
    RUN --> REST["all other suites<br/>jest --maxWorkers=E2E_WORKERS (default half the CPUs, max 4)"]
    SH --> FF1["headless Firefox per shard<br/>page kept loaded per sandbox"]
    NM --> FF2["shared headless Firefox<br/>per Jest worker"]
    REST --> FF2
    FF1 --> BODY["real WebDriver keys →<br/>sandbox model assertions (docJSON, selectionJSON…)"]
    FF2 --> BODY
```

The five matrix groups are balanced by observed runtime
(`slate,docs | quill,prosemirror | lexical,cm6,ace | list,notion,textarea |
contenteditable,input,datadog`); fewer shards merge adjacent groups. Shards and
the rest overlap by default (`E2E_OVERLAP=0` restores the sequential,
low-memory path); CI sets `E2E_OVERLAP=0` because a four-core runner peaks at
seven Firefoxes otherwise. `SANDBOX_HEAVY=1` opts into the heavy cases;
`HEADED=1` watches either suite.

Firefox preferences for the run: headless, `network.dns.localDomains` maps
`jira.atlassian.net` to the local sandbox server (so the Jira site policy
matches without external DNS), and geckodriver runs with
`--allow-system-access` to evaluate scripts in extension pages (test browser
only).

### 7.4 Sandboxes, capabilities and the coverage gate

The editor sandboxes (`e2e/sandboxes/`, from Tridactyl's test suite) are
model-faithful stand-ins: the matrix asserts **the editor's own model**
(`docJSON()`, `selectionJSON()`), not just DOM state. Each sandbox page
exposes a contract (`window.ready`, `docText()`, `placeAt()`, `caret()`,
`reset()`…); `EditorPages` (`e2e/editor_fixture.ts`) serves them from an
in-process HTTP server keyed by request path.

| Sandbox | Page | Model | Notes |
| --- | --- | --- | --- |
| `prosemirror` | `/jira` | ProseMirror + ADF-like marks | served under `jira.atlassian.net` |
| `quill` | `/slack` | Quill 2 Delta | Slack-like composer |
| `slate` | `/discord` | Slate + React 19 | Discord composer |
| `lexical` | `/lexical` | Lexical 0.54 | history + lists |
| `cm6` | `/codemirror` | CodeMirror 6 | virtualized contenteditable |
| `ace` | `/ace` | Ace | hidden mirrored textarea; most `notApplicable` entries |
| `datadog` | `/datadog` | pill-bar editor | chrome and quoted-token edge cases |
| `textarea`, `input` | `/textarea`, `/input` | plain fields | `input` skips linewise cases |
| `contenteditable` | `/contenteditable` | hand-rolled | |
| `notion` | `/notion` | `data-block-id` multi-root | Notion-shaped |
| `list` | `/list` | `<li>` schema with Tab nesting | drives `>>`/`<<` |
| `docs` | `/docs` | key-only hidden iframe | Docs accessibility surface |

The matrix is **generated**, not hand-written: 65 case specs
(`e2e/sandboxes/cases.ts`, grouped edit/motion/operator/visual/insert/search/
history/register/site/edge) × applicable sandboxes ≈ 680 tests, with run
bodies in `MATRIX_RUNS` ("a spec without a run or a run without a spec is a
source-of-truth bug" — it throws at load). `knownFailures` run as expected
failures and **fail when they start passing**, so the list cannot rot.
Applicability is by *surface features* (`multiline`, `singleLine`, `lists`,
`history`, `iframe`, `keyOnly`…), not by case id.

The **capability manifest** (`e2e/sandboxes/capabilities.ts`, 77 entries)
declares the supported command surface per feature area; `registry.ts`
annotates each sandbox with `notApplicable` / `knownBugs` reasons. The
declarations are enforced by a browser-free **coverage gate** — a unit test,
`tests/matrix_coverage.test.ts` — which pins the whole contract together:

```mermaid
flowchart LR
    CMD["src/vim/commands.ts<br/>82 commands + 11 native fallbacks"] --> CAP["capabilities.ts<br/>77 capabilities<br/>every command must be declared"]
    CAP --> CAS["cases.ts<br/>65 matrix cases<br/>each covers capability ids"]
    REG["registry.ts<br/>13 sandboxes<br/>notApplicable / knownBugs with reasons"] --> CAS
    CAS --> RUN["editor_sandboxes.local.test.ts<br/>MATRIX_RUNS + model assertions<br/>~680 generated tests"]
    CMD -.->|"gate: command declared,<br/>capability keys bound in production maps"| GATE["tests/matrix_coverage.test.ts<br/>jsdom, no browser,<br/>fails on unexplained gaps"]
    CAP -.-> GATE
    REG -.-> GATE
    CAS -.-> GATE
```

The gate checks, among other things: every command in `commands.ts` appears in
the manifest; every capability's keys exist in the production keymaps; case
and sandbox annotations reference real ids with non-empty reasons; single-line
sandboxes skip by surface; test-only keymap overrides are declared and
justified; and the built coverage report has `gaps === []` and `bugs === []`
— the matrix is expected to reach **0 bug, 0 gap**.

### 7.5 Package smoke tier

`npm run e2e` packages the production zip first, then `tests/smoke.cjs`
installs it in a **fresh headless profile** (never `build-test/`) and drives
real WebDriver keys against `tests/fixture.html`. The 16 checks cover the
lifecycle end to end: insert typing, Escape → normal, `D`, `u`, `x`, `j`/`k`,
visual `d`, `o`, textarea and single-line input cases, **password exclusion**
(badge hidden, typing passes through), Notion-like block walking via
synthetic ArrowDown (a fixture log accepts only full-shape events), unit-walk
`G`/`gg`/`}`, block `dd`, and second-Escape release to the host.

`npm run e2e:tridactyl` (19 checks) additionally installs a real Tridactyl from
a local checkout, applies the `contrib/tridactylrc` coexistence config
programmatically, then verifies: external visual `f` hints exactly the
formatting buttons and restores the selection; Escape cancels an external
hint and restores visual mode; and the guest's own normal-mode `f` (find-char)
is not shadowed by the external binding.

### 7.6 What each tier is for

| Defect class | Caught by |
| --- | --- |
| Word/bracket/search algorithm regressions | Unit (`text.ts` is pure — fast exhaustive cases) |
| Router/register/mode-transition regressions | Unit + typed `Outcome` assertions |
| Unexplained e2e coverage gaps, stale sandbox annotations | Coverage gate (unit tier, no browser) |
| Real-browser selection/synthetic-key behaviour; rich editor models (ProseMirror, Slate, Quill, Lexical, CM6, Ace); iframes, shadow DOM, cross-frame prompt | E2E matrix |
| Packaging/manifest/permission mistakes, prod-vs-test build drift, AMO-visible regressions | Smoke (tests the shipped zip) |
| Tridactyl coexistence regressions | `e2e:tridactyl` + `tridactylrc.test.ts` |

## 8. Repository map

```
src/                 guest layer + engine (TypeScript, esbuild-bundled)
  content.ts         entry wiring: key listeners, soft-line hook, playground, boot
  shell/             lifecycle (activation/release), pure parser, event helpers
  overlay.ts         one child↔top envelope for badge, keycast and prompt
  editor/            adapter-v2 contract, shared line model, fake/flat/rich/ace/mirror adapters
  target.ts          editor resolution, sensitive-field exclusion, iframes/shadow
  keys.ts            KeyboardEvent → canonical key token
  keymap.ts          prefix-aware keymap matcher
  keymaps.ts         default maps, user overrides, external binding merge
  router.ts          command dispatch, registers, mode transitions
  state.ts           Mode union + global state
  selection.ts       direction-aware selection snapshot/restore
  editor_utils.ts    realm-safe element predicates
  settings.ts        typed settings, site rules, storage sync
  options.ts         options page form + playground channel
  ui.ts / badge.ts   mode badge
  keycast.ts         key echo HUD
  style.ts / theme.ts  ring CSS, user CSS, palette
  commandline.ts     the / and ? prompt + focus guard
  frame.ts           frame role flags
  host.ts            Tridactyl transport (discovery, runbinding, release)
  host_action.ts     snapshot → suspend → run → restore-or-stand-down
  testhook.ts        test-build config plumbing (prod: no-op)
  vim/               the extracted engine (see §4.5)
    dom/             model.ts (block model/caret) + keys.ts (synthetic dispatch)
    sites/           policies.ts (page truths) + keys.ts (semantic vocabulary)
    visual/          selection.ts, objects.ts, line.ts, edits.ts, mirror.ts
    surface/         EditingSurface contract, resolver, drivers (flat, dom,
                     ace), shared span math, in-memory fake + probes
    native_lane.ts   key-only mirror decision + applyToElem plumbing
extension/           manifest (MV2), icons, options.html, playground.html,
                    test harness pages (not all copied into every build)
e2e/                59 local e2e suites, session/pooling helpers,
                    sandboxes/ (13 editors, capabilities, cases, registry)
tests/              45 unit suites, jsdom shims, surface/adapter conformance,
                    fixture.html, smoke.cjs, screenshots.cjs, coverage gate
scripts/            e2e-run.mjs (sharding), package-source.mjs (AMO archive)
build.mjs           esbuild wrapper, prod/test variants
amo/                 listing metadata, reviewer notes, screenshots
contrib/            tridactylrc (coexistence config), example stylesheet
docs/               this file, EDITING_SURFACE_TARGET, EDITOR_MODEL_ADAPTERS,
                    IMPLEMENTATION_PLAN, ROADMAP, RELEASING,
                    TRIDACTYL_INTERFACE
.opencode/skills/   amo-release automation skill
```

## 9. Reference tables

**Storage keys** (`browser.storage.local`):

| Key | Written by | Read by |
| --- | --- | --- |
| `settings` | `options.ts` (`saveSettings`), e2e harness (`tri.settings.set`) | every content script via `settings.ts`; e2e cleanup removes it |
| `__vimceratopsTestConfig` | e2e harness (`tri.config.set`) | `src/testhook.ts` in every frame (test build only) |
| `__vimceratopsTestClip` | harness `tri.excmds.yank`, `router.ts` via `recordTestClip` (test build only) | yank assertions via `tri.excmds.getclip` |

**postMessage channels** (all in-page, documented as forgeable):

| Channel | Direction | Purpose |
| --- | --- | --- |
| `__vimceratopsOverlay` | child ↔ top | badge status, keycast (keys/action/rect), prompt open/ack/result; one 2.5 s external TTL |
| `__vimceratopsPlayground` | options → embedded playground | ping / ready / live settings preview |

**Injected DOM / attributes**: `#vimceratops-mode`, `#vimceratops-notice`,
`#vimceratops-keycast`, `#vimceratops-commandline`,
`#vimceratops-ring-style`, `#vimceratops-user-style`;
`data-vimceratops-field-mode` (ring + e2e mode checks),
`data-vimceratops-commandline-open` (focus guard marker),
`data-vimceratopsTestReady` (test config applied) and
`data-vimceratopsGuestReady` (settings + config, e2e F8 readiness signal),
`data-vimceratops-options`, `data-vimceratops-editor` (options page scoping),
`window.__vimceratopsLoaded` (double-injection guard).

**Timing constants**: keymap prefix timeout 1 s · badge heartbeat 1 s /
external TTL 2.5 s · keycast fade 1.6 s / action grace 0.5 s · commandline ack
timeout 0.5 s · host discovery/release timeout 0.5 s · history
restored-selection guard 1 s · prompt match pin 0.25 s · count cap 1000 ·
Notion `settleMs` 80 (site policy).

**Tridactyl wire protocol**: `browser.runtime.sendMessage(hostId, { api:
"tridactyl", version: 1, command: "bindings" | "runbinding", args })`;
contexts `normal`, `visual`, `visualline` (discovered) and reserved `host`
(used only by the release path); host IDs tried in order: dev fork → stable →
beta variants; the bind is the grant, namespaced
`external<context>@{12592dde-4ffd-491c-bd88-4d144050e12f}maps`. The four IDs
tried are the development fork, stable, beta and beta-without-new-tab, in that
order.

## 10. Current state and next steps

Properties worth knowing when making design decisions. The ordered work plan
lives in [IMPLEMENTATION_PLAN.md](IMPLEMENTATION_PLAN.md); this section is the
architectural rationale for it.

- **CI is green.** `.github/workflows/ci.yml` runs `typecheck`, the unit suite,
  the production build, `web-ext lint`, and the headless e2e matrix. The e2e
  lane runs its matrix shards and worker lanes sequentially on a four-core
  runner; see [DEVELOPMENT.md](../DEVELOPMENT.md) for the known-flakes note and
  the isolation re-run protocol.
- **A local-machine dependency remains in the Tridactyl smoke.**
  `tests/smoke.cjs --tridactyl` reads the newest Tridactyl zip from a
  hardcoded checkout (`/home/matthias/git/tridactyl/web-ext-artifacts`). The
  16-check base smoke is fully self-contained; the 19-check variant is not
  portable until that path is parameterised.
- **Engine weight is concentrated.** The DOM model/dispatch split is 1,573
  lines, the visual family is 1,619 across `visual.ts` + `visual/*`, and the
  surface drivers add another 1,462. Any structural change to the block model
  or the selection engine has a large blast radius. The pure core (`text.ts`),
  the surface contract and the command `Outcome` seam are the stable contracts
  to build on.
- **The surface is the resolution point, but command bodies still branch.**
  `surfaceFor` now appears only inside the session; every command resolves
  through `sessionFor` (51 direct `surfaceFor` calls before WS1). The key-only
  decision and mirror plumbing are centralized (`session.keyOnly`,
  `native_lane.ts`), and `siteKeyOnly` is confined to `sites/policies.ts` and
  the flat driver. Substrate choice is now explicit: generic command modules
  use `session.kind`, the recorded native lanes use `isDomEditor`, and
  `isContentEditable` is down to nine occurrences in the DOM drivers, block
  model/key dispatch, the session kind check and the boundary helper. Two
  `applyToElem` calls and eight key-only selection-shape checks remain. Flat
  and DOM surfaces are per-call; only Ace is cached. `transaction` is a
  documented pass-through on flat/DOM, `expect` is a future stale guard, and
  the unused surface `nativeKey` was removed; the DOM driver declares
  `history: "none"` because the page owns
  undo, and its `undo()` delegates to `execCommand`. The rich/flat command
  branches are the main abstraction debt; the plan addresses them without
  reopening the deliberately deferred visual/operator boundary.
- **The platform modules are split.** `dom.ts` is a barrel over
  `dom/model.ts` (block model/caret) and `dom/keys.ts` (synthetic dispatch,
  settle, rich delete); `sites/index.ts` is a barrel over `sites/policies.ts` and
  `sites/keys.ts`; `visual.ts` is a motion orchestrator and public barrel over
  `visual/selection.ts`, `visual/objects.ts`, `visual/line.ts`,
  `visual/edits.ts` and `visual/mirror.ts`. Source modules import the narrow
  files, and `tests/architecture.test.ts` guards the barrels, `surfaceFor` and
  `siteKeyOnly` boundaries.
- **`sites/policies.ts` is broader than its name suggests.** It is the single
  page-truth mechanism (match predicates, edit hooks, unit walk, settle), while
  the neutral key vocabulary now lives in `sites/keys.ts`. It still also
  carries motion targets, caret writes and dispatch helpers; narrowing that is
  follow-up work.
- **MV2, Firefox-only.** The portability plan is a `platform.ts` layer
  (shadow-root access, `browser` vs `chrome`, page-realm key dispatch, MV3
  service workers). Nothing in the architecture forecloses it; the
  content-script design is the portable part, the manifest and realm tricks
  are the Firefox-specific part.
- **Planned feature seams already exist.** `:` ex command line, macros, marks,
  dot-repeat and a guest command registry fit the existing `dispatchExstr` →
  `router.ts` → `vimCommands` pipeline. A new command returns its own
  register/mode `Outcome`, so the dispatch layer needs no per-command change.
  Dot-repeat still deserves a fresh design against the current engine rather
  than reviving the removed M3d-ii lane.
- **The Notion path is flagged as the risky frontier.** The roadmap gates a
  typeahead queue + caret guard on a measurement protocol against a hostile
  Notion page (virtualised blocks, async `dd`/`o`/put), and plans a cheap
  `beforeinput` safety net independent of it. The settle signal landed as
  `waitForEditorChange`; its mutation assumption is the one Notion-specific
  thing still unproven.
- **Editor coverage is tiered and additive.** Tier 2 sandboxes (CKEditor 5,
  TinyMCE, Trix, Editor.js) and Tier 3 (Monaco, Draft.js, framework wrappers)
  are roadmap items; the sandbox contract (`e2e/sandboxes/README.md`), the
  capability manifest and the coverage gate are designed so adding one is a
  registry entry + bundle + capability annotations, gated without a browser.
- **The e2e suite speaks Tridactyl-POC vocabulary** (`mode input` = guest
  normal, `<F8>` as the activation key). It is consistently translated in
  `editor_session.ts` / `testhook.ts`, but it is a second naming scheme to
  keep in mind when writing new suites.
- **Settings sync/import/export are absent by design** ("stored locally and
  intentionally not synced"). The single `"settings"` storage key makes a
  future export/import trivial; `browser.storage.sync` would be the other
  obvious extension.
