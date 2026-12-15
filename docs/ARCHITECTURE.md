# Vimceratops Architecture

This is the consolidated technical architecture of Vimceratops: what ships, how
the runtime is put together, and how the test setup is organised. It is written
for contributors making design decisions; user-facing behaviour lives in
[README.md](../README.md), the day-to-day workflow in
[DEVELOPMENT.md](../DEVELOPMENT.md), the command surface in
[COMMANDS.md](../COMMANDS.md), and the optional host interface contract in
[TRIDACTYL_INTERFACE.md](TRIDACTYL_INTERFACE.md).

Current as of 2026-12-13. This is the **as-built** architecture after the
adapter-v2 rearchitecture: one `EditorAdapter` contract in `src/editor/`
sits between the Vim commands and the editing substrates. Earlier design and
migration records are in git history.

Vocabulary used throughout, matching the code comments:

- **Guest** — Vimceratops. It never owns the whole page, only the focused
  editor while it is active.
- **Host** — Tridactyl, when installed. It owns the page's normal mode; the
  guest "borrows" the keyboard while an editor is focused.
- **Engine** — `src/vim/`, the extracted Vim command implementations.
- **Adapter** — the `EditorAdapter` contract in `src/editor/contract.ts`
  plus the flat, rich, Ace, CodeMirror 5 and CodeMirror 6 adapters and the
  shared `LineEditor` model. Verbs are Vim operations (`move`, `selectObject`,
  `deleteLine`, `put`), never document offsets.
- **Integration layer** — the rest of `src/`, which finds editors, parses keys,
  resolves adapters, dispatches commands and draws UI.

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
    - [The editor adapter](#the-editor-adapter)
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
| Source | TypeScript; ~15.6k lines in `src/` — ~4.8k engine, ~5.5k adapter layer, ~5.3k integration |
| Editor adapter | One `EditorAdapter` contract (`src/editor/contract.ts`) with flat, rich, Ace and CodeMirror 6 adapters, a shared line model and a 31-case conformance suite; the legacy surface/session/key-only layer and the obsolete mirror adapter are gone |
| Bundler | esbuild → two IIFE bundles: `content.js`, `options.js` |
| Command surface | 82 registered `vim.*` commands over a typed `CommandContext`/`Outcome` layer (`src/vim/commands.ts`, `src/vim/command.ts`), no native-key fallbacks |
| Modes | `insert`, `normal`, `visual`, `visualline`, `operator`, `char` |
| Settings | `browser.storage.local`, key `"settings"`; per-site rules; live update without reload |
| Tests | Unit: jsdom, 38 files / 496 tests (7 adapter capability skips). E2E: Selenium + headless Firefox, 60 suite files plus the 710-case generated matrix. Smoke: 16 checks (19 with Tridactyl) against the production zip |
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
            CS["Vimceratops content script<br/>keys, modes, operators,<br/>editor adapters, badge"]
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
   (editor, adapter, Vim state, count, arguments) and returns an `Outcome`
   carrying its register, clipboard copy and mode transition. The dispatch
   layer applies that outcome; there is no side metadata table.
4. **Guest, not owner.** The layer activates only while an editable field is
   focused, boots in insert mode, and releases the keyboard back to the page
   (and to Tridactyl) on demand. It never changes the page's focus without an
   edit to justify it.
5. **Minimal, honest surface.** Two permissions, no network access, no
   background script, no clipboard read. Cross-frame channels are documented as
   forgeable by page scripts and carry no privileged data.
6. **One adapter seam.** Commands call Vim verbs on `EditorAdapter`; the
   adapters own the substrate. Page-native recipes (open-line, linewise put,
   history chords, Docs' key-only mirror) live inside the adapters and the
   site policy, never in command code. The command layer is substrate-free:
   the architecture ratchet counts zero DOM/selection/execCommand checks
   there, and new code goes through `src/editor/contract.ts`.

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

The engine (`src/vim/`, extracted from Tridactyl) holds the Vim algorithms,
the command layer and the site seam. The adapters live beside it in
`src/editor/`. The engine is ~4.8k lines; the adapter layer is ~5.5k.

| Module | Lines | Role |
| --- | --- | --- |
| `dom/model.ts` | 1071 | Block model, caret mapping and block-local motion targets |
| `dom/keys.ts` | 577 | Synthetic key/beforeinput dispatch, settle signal, rich delete cascade |
| `text.ts` | 578 | **Pure** string/offset Vim algorithms — no DOM at all |
| `sites/policies.ts` | 540 | Site policies: match predicates, unit walk, edit hooks, settle |
| `search.ts` | 335 | Literal search, wrapscan helpers and prompt-match pinning |
| `commands.ts` | 208 | The `vimCommands` registry over `CommandContext`/`Outcome` |
| `visual_commands.ts` | 206 | Visual mode: motions, objects, line mode, edits and put |
| `operator_commands.ts` | 172 | Pending d/c/y applied through the adapter |
| `modes.ts` | 165 | Key policy + default visual/operator/char maps |
| `command.ts` | 131 | Typed command context/outcome helpers |
| `history.ts` | 129 | Restored-selection guard around adapter history |
| `find_commands.ts` | 115 | `f`/`t`/`F`/`T`, `;`/`,`, `r` |
| `reveal.ts` | 99 | Keep the caret and matches scrolled into view |
| `sites/keys.ts` | 82 | Neutral semantic-key vocabulary and generic key table |
| `motion.ts` | 50 | Normal-mode motions through the adapter |
| `search_commands.ts` | 48 | `/`, `?`, `n`, `N`, `*`, `#` command entries |
| `put.ts` | 38 | `o`/`O` and `p`/`P` command entries |
| `operator_state.ts` | 36 | The single pending operator |
| `history_commands.ts` | 24 | `u` / `<C-r>` command entries |
| `caret.ts` | 19 | Input caret helpers |
| `dom.ts` | 14 | Compatibility barrel; source modules use the narrow files |

The adapter layer:

| Module | Lines | Role |
| --- | --- | --- |
| `contract.ts` | 183 | `EditorAdapter`, `Capabilities`, `Motion`, `TextObject`, `EditResult` |
| `line_editor.ts` | 665 | Shared Vim semantics over logical lines |
| `textdoc.ts` | 83 | Offset/line math for the shared model |
| `flat.ts` | 339 | `input`/`textarea` value + selection |
| `rich.ts` | 234 | Thin `EditorAdapter` facade over the rich modules |
| `rich_state.ts` | 363 | Block projection, line state and DOM rendering |
| `rich_motions.ts` | 378 | Motions, text objects and selection operations |
| `rich_writes.ts` | 415 | Range replacement, char/line deletes, selection delete |
| `rich_lines.ts` | 397 | Linewise visual put, open lines, put, indent |
| `rich_dom.ts` | 249 | Page-native open-line and linewise-put recipes |
| `rich_objects.ts` | 278 | Code-span and structural paragraph objects |
| `rich_soft_line.ts` | 176 | Empty soft-line promotion |
| `ace.ts` | 293 | Ace session/selection projection |
| `ace_surface.ts` | 414 | Ace's page-object bridge |
| `cm5.ts` | 329 | CodeMirror 5 document/selection projection |
| `cm5_bridge.ts` | 237 | CM5's wrapper-expando probe, state and selection/replace bridge |
| `cm6.ts` | 340 | CodeMirror 6 document/selection projection |
| `cm6_bridge.ts` | 300 | CM6's page-object probe, state and transaction bridge |
| `page_realm.ts` | 14 | `wrappedJSObject` access shared by the model bridges |
| `resolve.ts` | 151 | Element → adapter resolution and cache |
| `testing/fake.ts` | — | In-memory adapter used by the conformance suite |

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
Jira's ProseMirror keymap) accept the events. It is the one page channel still
built with `eval`: where a page's CSP blocks that, the synthetic-key fallbacks
decline (the model bridges above do not depend on it).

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

#### The editor adapter

The adapter is the seam between the engine and the substrate. It exists
because one Vim command must work on very different editors:

| Substrate | Adapter | Reads | Writes |
| --- | --- | --- | --- |
| `input` / `textarea` | `FlatAdapter` | `value` + selection through `LineEditor` | `execCommand("insertText")`, with a value splice + `input` event fallback |
| `contenteditable` | `RichAdapter` | the block model (`dom/model.ts`) | the page-first cascade: site hook → synthetic key → `beforeinput` → `execCommand` |
| Docs key-only mirror | `RichAdapter` (`keyOnly`) | the block model with text-level line endpoints | native keys and the `beforeinput` DataTransfer channel |
| Ace | `AceAdapter` | the page-realm `AceSurface` bridge | `session` range replacement inside Ace's undo manager |
| CodeMirror 5 | `CM5Adapter` | the page-realm `CM5Bridge` (`wrapper.CodeMirror`: document + selection) | `setSelection` / `replaceRange` on the instance, CM5's own history |
| CodeMirror 6 | `CM6Adapter` | the page-realm `CM6Bridge` (`view.state.doc` + selection) | one `view.dispatch` transaction, CM6's own history |

```mermaid
flowchart LR
    CMD["Vim command"] -->|"move / select / delete / put"| AD["EditorAdapter"]
    AD --> FLAT["FlatAdapter"]
    AD --> RICH["RichAdapter"]
    AD --> ACE["AceAdapter"]
    AD --> CM5["CM5Adapter"]
    AD --> CM6["CM6Adapter"]
    AD --> LINE["LineEditor<br/>shared Vim semantics"]
    RICH --> MODEL["dom/model.ts<br/>block read + page-first write"]
    CM6 --> VIEW["page-realm bridge<br/>EditorState + transactions"]
```

**Contract.** `src/editor/contract.ts` speaks Vim verbs, not offsets:
`move`, `selectObject`, `selectLines`, `convertSelection`, `swapSelectionEnds`,
`collapseSelection`, `deleteSelection`, `replaceSelection`, `deleteChars`,
`deleteLine`, `clearLine`, `openLine`, `put`, `indent`, `undo`/`redo`,
`search`/`searchWord`, and terminal `focus`/`reveal`. Reads are the selection
and the caret's line; writes return one `EditResult` carrying the removed
register text and an optional settle promise. `capabilities` declares the
structural verbs a substrate supports (`multiline`, `linewise`, `search`,
`indent`, `softLine`, `history`, `blocks`). Commands branch only on those
capabilities.

**Shared semantics.** `src/editor/line_editor.ts` implements the Vim
operations once over a logical-line document. Flat, Ace, CodeMirror 5,
CodeMirror 6 and the fake adapter synchronise a value/session/document into it
and apply the recorded `TextEdit` through their own channel; the rich adapter projects
`editorLines` into it and maps points back through `blockPointToDom`.
`textdoc.ts` owns the offset/line math. The old parallel visual-line state
machine is gone: a line selection is `selectionKind: "line"` on the same
model, with a `reversed` flag for `o` on a single line.

**Resolution.** `src/editor/resolve.ts` caches one adapter per element in a
`WeakMap`, in fail-closed order: CodeMirror 5 for an input inside `.CodeMirror`
(only when the page-realm bridge proves the instance; otherwise it declines
rather than flat-editing the hidden textarea), then Ace (only when the
page-realm bridge proves the session), then CodeMirror 6 for an element inside
`.cm-editor` (only when the page-realm probe proves the view; otherwise it
falls through), then the rich adapter for a readable contenteditable caret
(including Docs' key-only target), then flat. A key-only text input declines:
its visible value is a window, not the document. Line selections have no text caret on
flat/Ace/CM5/CM6, so the adapter remembers their endpoints; the rich adapter keys its
line state by the shared editing root so Notion's leaf-to-wrapper swaps keep
the selection.

**Page access and CSP.** The model adapters reach the page's own objects
through `wrappedJSObject` (`src/editor/page_realm.ts`), never `window.eval`.
Firefox applies the page's Content Security Policy to content-script
`window.eval` (Bug 1591983), so an eval-built bridge throws on any strict page
(the AWS console, GitHub) and every command silently declines while insert
mode keeps working. `wrappedJSObject` is the page object itself, so its
expandos (`container.env.editor`, `window.view`, the CM5 wrapper's
`CodeMirror` instance) and methods are reachable without evaluating a string.
Resolved adapters are reported through `setAdapterReporter`, so the debug log
names the loaded model and its capabilities; a probe that fails is reported
through `setResolutionReporter` (both gated by `settings.debug`) instead of
disappearing. The router logs each command with its adapter, warns on declined
commands and logs caught command failures with the adapter and target element
(`src/shell/log.ts`: `log`/`warn` follow `settings.debug`, `error` always
logs).

**Rich page recipes.** `src/editor/rich_dom.ts` owns the page-native open-line
and linewise-put recipes (`o`/`O`, `p`/`P`), `rich_soft_line.ts` owns empty
soft-line promotion, and `rich_objects.ts` owns code-span and structural
paragraph objects. These are DOM-shape recipes rather than the generic insert
cascade, and they preserve site behaviour byte-for-byte.

**History and search.** The rich adapter owns the history cascade (site hook →
model chord → `execCommand`); CodeMirror 6's history stays in CM6, reached by a
proven page-realm chord, while CodeMirror 5's history is driven through
`cm.undo()`/`cm.redo()`. The CM6 path requires the page to include CM6's
history extension; a page without it has no model history and `u`/`<C-r>`
decline.
The handler in `vim/history.ts` only adds the restored-selection guard.
Search selects through the adapter; `vim/search.ts` keeps prompt-match
pinning for pages that re-assert their own selection.

### 4.6 Site policies

The `SitePolicy` seam (`src/vim/sites/policies.ts`) quarantines all site knowledge.
There are three policies; Ace is no longer one of them — its adapter owns the
page-realm bridge, and a key-only text input declines rather than editing the
windowed value.

| Policy | Match | What it does |
| --- | --- | --- |
| `jira` | `.ProseMirror` on `atlassian.net` | Redo via Jira's own `Ctrl+Y` chord; history hook bypasses `execCommand` |
| `notion` | `[data-block-id]` | `settleMs: 80` (edits apply after the event returns); editing `units` per block for paragraph/document motions and whole-document visual-line; boundary keys (`j`/`k` via ArrowUp/Down preserve the column); `deleteLine` clears the block then Backspace so the page removes it |
| `docs` | `.docs-texteventtarget-iframe` | **key-only**: the accessibility mirror only accepts native keys; Home/End, newline, page-turn open-line recipe; insert/replace via the `beforeinput` DataTransfer channel; undo/redo via the Edit menu clicks. Adapted from Vim-For-Docs |

`keyOnly: true` means the DOM model is unusable and native keys are the only
channel. Docs is the sole member: its off-screen contenteditable target is a
window, not the document. The rich adapter reads it with text-level line
endpoints and serves it through the site hooks; there is no separate key-only
command lane, mirror adapter or native-fallback table any more. The per-site `openLineNewline` override
(soft Shift+Enter vs paragraph Enter) resolves through the settings rules;
the global default is `soft` because chat composers send on Enter.

`sites/policies.ts` carries the unit walk for Notion-shaped multi-root
editors, the edit hooks and the settle policy; the generic semantic-key table
lives in `sites/keys.ts`. Site knowledge has one owner: there is no second adapter or
command-level profile vocabulary. Narrowing the module's public surface
remains a cleanup opportunity.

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

The contracts that keep ~15.0k lines coherent — breaking one of these should be
a deliberate decision:

1. **The page's model is the source of truth.** Edits are delegated; there is
   no shadow document, no engine undo stack. Anything that mutates text
   directly is a bug.
2. **Vim verbs are the write primitive.** Commands call adapter verbs
   (`move`, `selectObject`, `deleteSelection`, `put`, …); each adapter turns
   them into a value splice, a DOM selection plus the page-first cascade, an
   Ace range or a site key recipe.
3. **The command outcome is the contract.** A command returns its register,
   clipboard intent and mode transition in band; the dispatch layer applies
   it and knows nothing about individual commands.
4. **Site knowledge lives only in `sites/policies.ts`.** The adapters call
   null-or-result `siteXxx()` hooks; commands never see site names.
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
9. **Substrates are mediated by the adapter.** New read/write paths go through
   `EditorAdapter`; command modules contain no DOM, selection, execCommand or
   key-only checks. Site recipes live in the adapters and `sites/policies.ts`.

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
        UT["jsdom, 36 files / 456 tests<br/>engine + guest layer + adapter conformance,<br/>execCommand and Selection.modify shims"]
        GATE["tests/matrix_coverage.test.ts<br/>coverage gate, browser-free"]
    end
    subgraph T2["Tier 2 — e2e matrix, npm run test:e2e"]
        SBX["13 editor sandboxes<br/>esbuild IIFE bundles"]
        HAR["harness page test.html<br/>window.tri + storage config shim"]
        MX["60 Jest files (59 suites) via Selenium:<br/>710 generated matrix tests<br/>+ behaviour suites + model assertions"]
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

Suites pick only the shims they need. The **adapter conformance suite** is the
executable spec for `EditorAdapter`: `tests/adapter_conformance.ts` runs the
same Vim-verb cases, and `adapter_fake`, `adapter_flat`, `adapter_rich`,
`adapter_ace` and `adapter_cm6` point them at each substrate. `FakeAdapter`
wraps the shared line model, so the semantics are tested without a browser;
the site-specific page behaviour is covered by the e2e matrix and smoke tier.

Other notable suites: `tridactylrc.test.ts` parses `contrib/tridactylrc` and
asserts every external bind uses the manifest client ID;
`matrix_coverage.test.ts` (below) fails CI on unexplained e2e coverage gaps
*without a browser*.

### 7.3 E2E tier (Selenium)

The suite was ported from the author's Tridactyl fork; all 60 files are named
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
| `cm5` | `/codemirror5` | CodeMirror 5 | hidden textarea mirror; instance on the `.CodeMirror` wrapper |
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
bodies in `MATRIX_RUNS` (`e2e/matrix.ts`) ("a spec without a run or a run
without a spec is a source-of-truth bug" — it throws at load). The shared
matrix runs through a `MatrixTarget`: the local Jest suite binds it to a
sandbox via `e2e/sandbox_target.ts`, and the opt-in live probe (`npm run
test:live -- --site notion|jira`) binds it to a real logged-in website through
an injected DOM probe (`e2e/live/`, `jest.config.live.cjs`). The live probe is
manual-login, headed and dev-only; it writes per-case deviation reports to
`artifacts-live/` plus a failure diagnostic bundle (state, probe view, HTML
snippets, action timeline and screenshot) under `artifacts-live/debug/`.
`knownFailures` run as expected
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
    CMD["src/vim/commands.ts<br/>82 commands + 0 native fallbacks"] --> CAP["capabilities.ts<br/>77 capabilities<br/>every command must be declared"]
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
  editor/            adapter-v2 contract, shared line model, fake/flat/rich/ace adapters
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
  editor/            adapter contract, shared line model, flat/rich/ace
                     adapters, rich page recipes, resolver + conformance double
extension/           manifest (MV2), icons, options.html, playground.html,
                    test harness pages (not all copied into every build)
e2e/                60 local e2e files (59 suites), session/pooling helpers,
                    sandboxes/ (13 editors, capabilities, cases, registry)
tests/              36 unit suites, jsdom shims, adapter conformance,
                    fixture.html, smoke.cjs, screenshots.cjs, coverage gate
scripts/            e2e-run.mjs (sharding), package-source.mjs (AMO archive)
build.mjs           esbuild wrapper, prod/test variants
amo/                 listing metadata, reviewer notes, screenshots
contrib/            tridactylrc (coexistence config), example stylesheet
docs/               this file, ROADMAP, RELEASING, TRIDACTYL_INTERFACE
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

Properties worth knowing when making design decisions. Open work lives in
[ROADMAP.md](ROADMAP.md); this section is the architectural rationale behind
the current shape.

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
- **Adapter weight is concentrated, but split by concern.** The rich adapter
  is no longer one large class: `rich.ts` is a thin contract facade over
  `rich_state` (projection/rendering), `rich_motions`, `rich_writes`,
  `rich_lines` and the page recipes (`rich_dom`, `rich_objects`,
  `rich_soft_line`). It is still the
  largest adapter because that is where the page-first write cascade and site
  quirks live. The shared line model and the pure `text.ts` core are the
  stable contracts; new substrates implement the adapter verbs rather than
  adding branches to commands.
- **The old surface/session layer is gone.** `src/vim/surface/**`,
  `editor_session.ts`, `native_lane.ts`, the old visual/operator/find/edit/
  indent/pure-helper modules and their key-only branches are deleted. Every
  command family — motions, edit, put, visual, operator, find, search,
  indent and history — runs through one adapter, and `tests/architecture.test.ts`
  enforces that no source module imports the retired layer.
- **The platform modules are split.** `dom.ts` is a barrel over
  `dom/model.ts` (block model/caret) and `dom/keys.ts` (synthetic dispatch,
  settle, rich delete); `sites/index.ts` is a barrel over `sites/policies.ts`
  and `sites/keys.ts`. Source modules import the narrow files, and
  `tests/architecture.test.ts` guards the barrels, the retired
  session/surface layer and the `siteKeyOnly` boundary.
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
