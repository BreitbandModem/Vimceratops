# Rearchitecture plan: adapter v2

Status: **complete** (Phases 0–3 landed 2026-12-13; Phases 4–5 remain
optional follow-ups). This plan supersedes the contract layer described in
[EDITING_SURFACE_TARGET.md](EDITING_SURFACE_TARGET.md) and the follow-ups
deferred by the closed [IMPLEMENTATION_PLAN.md](IMPLEMENTATION_PLAN.md).
[ARCHITECTURE.md](ARCHITECTURE.md) now describes the as-built adapter-v2
runtime.

## 1. The problem in one paragraph

`EditingSurface` models an editor as a **string with offsets**, but Vim
commands — and the DOM — are organised around **lines, blocks and structural
selections**. The contract therefore cannot express the operations Vim actually
performs (`dd`, `cc`, visual line, linewise put, paragraph objects, element
ranges), so every command keeps a bespoke DOM implementation next to its
surface implementation, plus a key-only mirror implementation. The same
behaviour exists in two or three places, and the substrate decision leaks into
14 of the 18 command modules. The fix is not more abstraction over offsets: it
is to move the seam up to **Vim operations** and make each substrate implement
those operations once.

## 2. Decisions

| # | Decision | Consequence |
|---|---|---|
| D1 | **Ambitious rewrite** of the editor layer, not incremental hardening | The surface contract and `editor_session` are deleted at the end of Phase 3 |
| D2 | **Docs/key-only becomes a real adapter** (initially `MirrorAdapter`; later the rich adapter's key-only mode) | `keyOnlyInput`, `nativeFallbacks`, `native_lane.ts` and the per-command mirror branches are deleted |
| D3 | **Visual-line is folded into visual** (`kind: "line"` on the selection) | `visual/line.ts`'s parallel state machine and ~16 `visual_line_*` commands collapse into the visual implementation |
| D4 | **Commands branch on capabilities, never on substrate** | `isDomEditor`, `kind === "dom"` and `keyOnly` are forbidden in command modules and enforced by a test |
| D5 | **The adapter exposes Vim verbs, not offsets** | Motions, text objects, selection shape and structural edits are adapter operations; commands never compute DOM ranges |
| D6 | **All writes are async** | One `Promise<EditResult>` shape replaces every `boolean \| Promise<boolean> \| Register \| Promise<Register>` union and the sync-or-promise adapters (`deletionOutcome`, `applyRegister`, `isThenable`) |
| D7 | **The adapter is passed explicitly** | `sessionFor`, the per-element session stack and ambient resolution disappear; commands are directly testable |

## 3. Target architecture

```mermaid
flowchart TB
    subgraph SHELL["shell/ — substrate-blind"]
        L["lifecycle.ts<br/>activate / release / focus / mouse"]
        P["parser.ts<br/>counts, pending keys, key → action"]
        D["dispatch.ts<br/>registry, outcomes, register, clipboard"]
    end
    subgraph VIM["vim/ — Vim state machine"]
        S["state.ts<br/>mode, count, pending operator/char, search, register"]
        C["commands/*<br/>motion, operator, edit, put, visual, find, search, yank"]
    end
    subgraph ED["editor/ — one adapter per substrate"]
        R["resolve.ts<br/>element → adapter"]
        F["flat.ts<br/>input / textarea"]
        H["rich.ts<br/>contenteditable + block model"]
        A["ace.ts<br/>Ace session bridge"]
        M["mirror.ts<br/>windowed key-only (Docs)"]
        FAKE["testing/fake.ts<br/>executable spec"]
    end
    P --> D
    D --> C
    C --> S
    C -->|"verbs"| R
    R --> F
    R --> H
    R --> A
    R --> M
    S --> C
    C -.->|"conformance"| FAKE
```

Three rules make the layering hold:

1. **Commands know no substrate.** They may read `capabilities` (e.g.
   `linewise`, `search`, `indent`) but never `element`, `isContentEditable`,
   `ownerDocument`, `getSelection`, `execCommand` or a driver kind.
2. **The adapter knows no page chrome.** Site-specific knowledge stays behind
   `sites/policies.ts`, which only adapters import.
3. **The shell knows no Vim semantics.** It turns trusted keys into
   `(command, count, args)` and applies the command's outcome.

### 3.1 The adapter contract

Indicative shape; exact names settle in PR 3.0, but the vocabulary is the
design:

```ts
export type AdapterKind = "flat" | "rich" | "model" | "mirror"

export interface Capabilities {
    multiline: boolean      // logical lines beyond the caret's
    linewise: boolean       // dd / V / linewise put have a structural channel
    search: boolean         // whole-document literal search
    indent: boolean         // >> / <<
    softLine: boolean       // Enter may promote an empty soft line
    history: "editor" | "browser" | "keys" | "none"
}

export type Motion =
    | "char_forward" | "char_backward"
    | "word_forward" | "word_backward" | "word_end"
    | "big_word_forward" | "big_word_backward" | "big_word_end"
    | "line_down" | "line_up"
    | "line_start" | "line_first_nonblank" | "line_end"
    | "paragraph_forward" | "paragraph_backward"
    | "document_start" | "document_end"
    | "half_page_up" | "half_page_down"
    | "matching_bracket"
    | { find: string; kind: "f" | "t" | "F" | "T"; repeat: boolean }

export type TextObject =
    | "word" | "big_word" | "paragraph"
    | "parens" | "brackets" | "quotes" | "single_quotes" | "backticks"

export type SelectionShape = "none" | "char" | "line"

export type EditResult =
    | { ok: true; settled?: Promise<void> }
    | { ok: false; reason: "unsupported" | "rejected" }

export interface EditorAdapter {
    readonly id: string
    readonly kind: AdapterKind
    readonly capabilities: Capabilities

    // --- reads ---------------------------------------------------------
    /** Text of the current selection, or null when collapsed. For a
     *  linewise selection this includes one "\n" per line. */
    selectionText(): string | null
    /** The selection shape the substrate currently renders. */
    selectionShape(): SelectionShape
    /** The caret's logical line, without its break. Hot path. */
    caretLineText(): string

    // --- motions -------------------------------------------------------
    /** Move the caret, or extend the selection from its anchor.
     *  False when the motion has no target (Vim aborts). */
    move(motion: Motion, count: number, extend: boolean): boolean
    /** Select a text object. `change` is cw's special word bound. */
    selectObject(object: TextObject, around: boolean, change?: boolean): boolean
    /** Turn the caret into a whole-line selection, extending from the
     *  current one when `extend` (V / V+j). */
    selectLines(count: number, extend: boolean): boolean
    /** v from line mode / V from char mode. */
    convertSelection(kind: "char" | "line"): boolean
    swapSelectionEnds(): boolean
    collapseSelection(to: "start" | "end"): boolean

    // --- edits ---------------------------------------------------------
    deleteSelection(linewise: boolean): Promise<EditResult>
    replaceSelection(text: string): Promise<EditResult>
    replaceChar(char: string, count: number): Promise<EditResult>
    deleteChars(count: number): Promise<EditResult>       // x
    deleteToLineEnd(): Promise<EditResult>                // D
    deleteLine(count: number): Promise<EditResult>        // dd
    clearLine(): Promise<EditResult>                      // cc
    openLine(where: "above" | "below"): Promise<EditResult>
    put(text: string, linewise: boolean, after: boolean): Promise<EditResult>
    indent(shift: 1 | -1, linewise: boolean): Promise<EditResult>
    undo(): Promise<boolean>
    redo(): Promise<boolean>

    // --- whole-document semantics -------------------------------------
    search(query: string, direction: "forward" | "backward"): boolean
    searchWord(direction: "forward" | "backward"): boolean

    // --- terminal ------------------------------------------------------
    focus(): void
    reveal(): void
    /** Insert-mode hook: commit an empty soft line to a block boundary.
     *  Only rich adapters implement it. */
    promoteSoftLine?(): Promise<boolean>
}
```

Notes:

- The **hot path stays cheap.** `move` and `selectObject` may resolve
  block-locally without materialising the whole document (the C2 invariant).
  `search` and whole-document paragraph objects are the only cold paths.
- The adapter does **not** expose offsets, lines or blocks. Each adapter builds
  its own internal line table from the shared pure helpers in `text.ts`; no
  offset vocabulary crosses the seam.
- The register text for a delete is read **before** the write with
  `selectionText()` / `caretLineText()`, so a write never has to return it.
- `EditResult.ok` is the old `ApplyResult.applied`; `settled` keeps the
  Notion-style "the page commits on a later task" signal. Commands `await` the
  write itself, so no command distinguishes sync from async.

### 3.2 Substrate mapping

| Verb | flat (`input`/`textarea`) | rich (contenteditable) | Ace (`model`) | mirror (Docs) |
|---|---|---|---|---|
| `move` | `text.ts` over `value` | block-local `blockMotionTarget`; `selection.modify` for visual lines; site boundary keys | session text + `text.ts` | in-window arrows; else native semantic key |
| `selectObject` | `text.ts` pairs/words/paragraphs | block-local words; whole-doc pairs; `selectLines` for paragraph blocks | session text | window text; else decline |
| `selectLines` | start-of-first to end-of-last+break | element range over units (the old `renderLineSelection`) | session line range | mirrored line text endpoints |
| `replace` | selection + `execCommand`/value splice | page-first cascade (site hook → key → `beforeinput` → `execCommand`) | `session.replace` | site insert/replace key |
| `deleteSelection` | `replace("")` | `deleteRichSelection` cascade, block cleanup | session replace | site delete key / `beforeinput` |
| `deleteLine` | line range replace | unit range + emptied-block cleanup | session remove lines | site `deleteLine` / native |
| `openLine` | newline insertion | site `openLine` / synthetic Enter / `insertParagraph` | session insert line | native `o`/`O` |
| `put` / `indent` | pure plans | unit/line recipes | session ops | native `p` / Tab |
| `search` | `text.ts` | `editorText` once | session text | **unsupported** |
| `undo` | browser | browser | Ace undo manager | EDIT-menu / chords |

### 3.3 State

One `VimState` object in `src/vim/state.ts` owns every transient:

```ts
interface VimState {
    mode: Mode
    count: string
    pendingKeys: string[]
    operator: { kind: "d" | "c" | "y"; count: number } | null
    charCapture: "f" | "t" | "F" | "T" | "r" | null
    lastFind: { char: string; kind: "f" | "t" | "F" | "T" } | null
    search: { query: string; direction: "forward" | "backward" } | null
    register: { text: string; linewise: boolean } | null
    visual: { kind: "char" | "line" } | null
}
```

- `mode` and `visual.kind` are deliberately redundant: the badge/keymaps keep
  the `visualline` name, the implementation has one code path.
- `setMode` no longer imports `operator.ts` or `find.ts` to cancel them; it
  clears the fields it owns.
- Stale-editor checks move to the dispatch boundary (one element per dispatch).

### 3.4 Commands and outcomes

```ts
interface CommandContext {
    readonly adapter: EditorAdapter
    readonly state: VimState
    readonly count: number
    readonly args: readonly string[]
}

interface Outcome {
    register?: { text: string; linewise: boolean }
    clipboard?: boolean   // explicit yank copies; deletes do not
    mode?: Mode
    /** false = the command declined; the router leaves the mode alone. */
    ok?: boolean
}

type CommandFn = (ctx: CommandContext) => Promise<Outcome | void>
```

- `CommandMeta`, `repeatCommand` and `applyCommandMeta` are deleted. Counts are
  always passed in; the command decides whether to use them.
- A command that arms a pending operator or char capture returns its mode
  (`{ mode: "operator" }`, `{ mode: "char" }`); `setMode`'s cancellation rules
  move into `dispatch`.
- The registry shrinks by parameterising generated vocabulary:
  `vim.text_object inside word` instead of 20 `visual_*` entries;
  `vim.visual_line_motion` disappears with the visual merge.
  Target: 82 commands + 11 native fallbacks → ~60 commands; the fallbacks
  move into the mirror adapter in Phase 3.

Phase 1 implements this as a **command layer** over the existing
element-based engine functions: `src/vim/commands.ts` holds the `Outcome`
wrappers, while the engine modules keep their current signatures and the
session resolution. Phase 3 folds the layer into the adapters. The helper
types accept a synchronous result during this phase; adapter writes become
uniformly async when the verbs land.

### 3.5 Shell

`content.ts` becomes wiring. Three modules:

- `shell/lifecycle.ts` — activation, deactivation, release, focusin/focusout,
  mousedown/mouseup selection entry, settings reaction, Tridactyl suspension.
- `shell/parser.ts` — pure: `(state, key, keymaps) → Action`
  (`count`, `pending`, `dispatch(command, args, count)`, `insertEscape`,
  `release`, `swallow`, `pass`). Unit-tested without DOM.
- `shell/dispatch.ts` — resolves the editor and adapter once per keypress,
  runs the command, applies the outcome, owns register/clipboard/test-hook
  writes. Keeps the `mode`, `prompt_search`, `tridactyl.runbinding` and
  `composite` grammar.

### 3.6 UI and settings

- **One overlay channel**: a single child→top envelope
  `{ mode, suffix, keys, action, rect, prompt }` with one TTL and one
  `event.source` trust rule. `ui/badge`, `ui/keycast` and `ui/prompt` become
  renderers; the three heartbeat implementations collapse into one.
- **Schema-driven settings**: one table (`key`, type, default, validate,
  label, section, control) generates defaults, the sanitiser and the options
  form bindings. `Settings`/`DEFAULT_SETTINGS`/`sanitizeSettings`/`options.ts`
  stop drifting apart.

## 4. Behaviour changes to record

These are accepted as part of the plan; each gets an entry in `CHANGELOG.md`
and a matrix case where applicable.

1. **One newline convention.** The internal whole-document text is
   `lines.join("\n")` with no trailing phantom line. Today the DOM form appends
   one `"\n"` per block, so it reports an extra empty last line; document-end
   motions only work because offsets clamp. Expect one or two matrix
   expectation updates at the document edge.
2. **Visual-line folded.** `V`, `v`, `o`, `j`, `k`, `gg`, `G`, `d`, `c`, `y`,
   `p`, `>`, `<` all keep working and the `visualline` mode name, badge and
   `settings.keymaps.visualline` context are preserved. The parallel
   `visual_line_*` command names are retired (maps point at the visual
   commands).
3. **Code spans.** `i\`` / `a\`` on a rich code mark select the mark's text
   range rather than the `<code>` element. Deleting the text removes the mark
   in every tested editor; if a sandbox disagrees, add a narrow
   `selectInline` hook rather than a command branch.
4. **Async edits.** Mode and register updates for a synchronous cascade now
   complete one microtask later. No user-visible change expected; the e2e
   suites and smoke tier gate it.
5. **Docs is a windowed adapter.** Whole-document search and cross-window
   paragraph motions decline (they already effectively do). Line edits,
   open-line, indent and visual-line within the mirror keep working through
   native keys.
6. **Capabilities, not kinds.** A single-line `input` declares
   `linewise: false`; `dd` and `V` decline instead of being special-cased.

## 5. Migration

Each PR is independently landable. The e2e matrix (13 sandboxes × 65 cases)
plus the smoke tier is the behaviour gate. A PR may not add a new substrate
branch; every migration PR must delete one.

### Phase 0 — Baseline, guardrails, metrics (1 PR)

- Add `scripts/architecture-metrics.mjs`, run as `npm run metrics`: counts
  substrate checks in command modules, `keyOnlyInput`, `sessionFor`,
  `execCommand` outside `editor/`, native-fallback and registry entries,
  and contract members without production consumers.
- Extend `tests/architecture.test.ts` with the target rules as a per-file
  **ratchet** (only shrinks; a new file or a larger count fails):
  - no `isDomEditor`, `isContentEditable`, `kind === "dom"`, `keyOnly`,
    `ownerDocument`, `getSelection`, `execCommand` in the command modules;
  - no `sessionFor`/`keyOnlyInput` resolution inside command modules;
  - no substrate/site import from command modules;
  - `execCommand` stays inside the substrate modules;
  - the speculative capability fields stay unread.
- Record the current baseline (unit tests, matrix, smoke) in this document.

Gate: CI green; metrics committed.

**Phase 0 is landed (2026-12-13).** `npm run metrics` prints the trend report
(`scripts/architecture-metrics.mjs`, wired into CI after the unit suite);
`tests/architecture.test.ts` pins the per-file debt tables and the six dead
capability fields as a ratchet. The baseline is recorded in §6. Unit suite:
38 files / 600 tests (39 / 611 after Phase 1). No source behaviour changed.

### Phase 1 — State and outcomes (2–3 PRs)

1. **`VimState`.** Move operator pending, char capture, last find, search
   memory, visual kind and register into `state.ts`; delete the module-level
   state in `operator.ts`, `find.ts`, `search.ts`, `visual/line.ts`,
   `history.ts`. `setMode` clears only its own fields.
2. **Outcomes.** Introduce `CommandContext`/`Outcome`; make every command
   `async`; delete `CommandMeta`, `repeatCommand`, `applyCommandMeta`; pass
   count universally; move clipboard/register decisions in-band.
   `tests/router.test.ts` and `tests/commands.test.ts` are rewritten against
   the outcome table.
3. **Dispatch boundary.** `runCommand` resolves the editor and adapter once and
   passes the context; keep the old surface behind an internal adapter wrapper
   until Phase 3 replaces it.

Gate: unit suite, router/command tests, focused e2e (operators, change, put,
visual, native undo), behaviour unchanged.

**Phase 1 is landed (2026-12-13).** One `VimState` owns mode, register, count,
pending keys, the pending operator, the char capture, the last find and the last
search; `setMode` clears its own fields. `src/vim/command.ts` defines
`CommandContext`, `Outcome`, `CommandFn` and the outcome helpers;
`src/vim/commands.ts` is now a typed command layer over the existing engine
functions, so `CommandMeta`, `repeatCommand` and `applyCommandMeta` are gone
(42 metadata entries → 11 native fallbacks, 82 commands). Counts belong to the
command that takes them; the register is read from `state`, never injected as
arguments; the clipboard and mode are returned in band. `runCommand` resolves
the editor and session once and applies the outcome.

The engine functions are still element-based and resolve through the active
session; Phase 3 (adapter v2) replaces them with adapter verbs and deletes the
command layer. This keeps the migration reviewable: no engine range math was
rewritten in Phase 1.

Unit suite: 39 files / 611 tests, including `tests/command_outcomes.test.ts`.
Focused e2e: 14 suites / 82 tests across operators, change, put, visual,
visual-line, yank, search, find-operator, native undo and sites, green. Full
matrix: 710/710 cases (0 bug / 0 gap) across the 13 sandboxes; production
smoke: 16/16.

### Phase 2 — Shell and overlay (2 PRs)

1. **Shell split.** Extract `shell/parser.ts` (pure) and
   `shell/lifecycle.ts` from `content.ts`; `content.ts` becomes wiring.
   Add `tests/parser.test.ts` covering counts, prefixes, insert escape,
   release, unmapped-key swallowing and host suspension.
2. **Overlay channel.** Replace the three `postMessage` protocols with
   `ui/overlay.ts`; keep element ids/classes (`#vimceratops-mode`,
   `#vimceratops-keycast`, `#vimceratops-commandline`,
   `data-vimceratops-field-mode`) and the commandline focus guard.

Gate: iframe/shadow/commandline/settings e2e suites; smoke.

**Phase 2 is landed (2026-12-13).** `src/shell/parser.ts` is the pure key
grammar (counts, prefixes, insert escape, release, char capture, operator
cancel, unmapped-key policy) with `tests/parser.test.ts`;
`src/shell/lifecycle.ts` owns activation, release, focus/mouse tracking, host
suspension and the settings reaction; `src/shell/events.ts` and
`src/shell/log.ts` are the shared helpers. `content.ts` fell from 730 to 284
lines and is now wiring: key listeners, the soft-line Enter hook, the
playground channel and boot.

`src/overlay.ts` is the one child↔top envelope for badge status, keycast and
prompt open/ack/result, with one trust rule (top accepts a subordinate source;
a child accepts only `window.top`) and one shared external TTL. `ui.ts`,
`keycast.ts` and `commandline.ts` subscribe to it instead of running three
listeners and three tags; the playground keeps its separate settings-preview
channel.

Unit suite: 40 files / 624 tests. Focused e2e: 10 suites / 74 tests across
mode recovery, mouse/keyboard visual, insert edges, both commandline paths,
settings, sites, iframes and shadow DOM, run after both the shell split and
the overlay change. Full matrix: 710/710 cases (0 bug / 0 gap); all 58 e2e
suite files / 317 tests green; production smoke: 16/16.

### Phase 3 — Adapter v2 (the core)

Ordering is dependency-driven. The old surface stays available to unmigrated
commands; the metric allowlist shrinks with every PR and is empty at the end.

**3.0 Contract + fake (1 PR).**
`src/editor/contract.ts` (types above), `src/editor/textdoc.ts` (internal line
table + shared motion/object resolvers over `text.ts`),
`src/editor/testing/fake.ts` (in-memory adapter), and
`tests/adapter_conformance.ts`. Replace `tests/surface_conformance.ts` once
3.7 lands. The fake is the executable spec for every verb, including linewise
selection, counts, object nesting and `settled` writes.

**3.1 Flat adapter (1 PR).**
`src/editor/flat.ts` over `input`/`textarea`; port `FlatSurface`, `putPlan`,
`openLinePlan`, `lineDeleteRange`. Prove the contract.

**3.0 and 3.1 are landed (2026-12-13).** `editor/contract.ts` defines the
verb-oriented adapter (motions, objects, char/line selection, edits, search,
capabilities, `EditResult`). `editor/line_editor.ts` is the shared pure model
that implements every verb once over a line table; `editor/textdoc.ts` is the
one line/offset conversion. `testing/fake.ts` wraps `LineEditor` with history
and is the executable spec; `flat.ts` synchronises an input/textarea value and
selection into the same model and applies the recorded `TextEdit` through
`execCommand`/the input-event fallback.

`tests/adapter_conformance.ts` is the shared 31-case suite; it runs against
the fake and flat adapters (flat skips the editor-history and indent cases and
declares them via capabilities). The line selection has no flat DOM shape, so
the flat adapter keeps its line endpoints between calls: **adapter instances
are per element** (the resolver caches them), not per call. The existing
surface remains the production path until the command families migrate.

Unit suite: 42 files / 686 tests (2 capability skips at that point). No
production behaviour changed yet.

**3.2 Rich adapter: read + motions (1–2 PRs).**
`src/editor/rich.ts` builds a line table from `editorLines`/`editorBlocks` and
implements `move`, `selectObject`, `selectLines`, `convertSelection`,
`swapSelectionEnds`, `collapseSelection`, `reveal`, `focus`. Port the DOM
motion quirks from `motion.ts` (pill chrome, invisible joiners, wrapped visual
lines, block boundary keys) and the block-local word/object paths from
`visual/objects.ts`. `search`/`%`/quotes use the whole-document projection once.

**3.2 is landed (2026-12-13).** `editor/rich.ts` projects `editorLines` into
the shared `LineEditor` and maps points back through `blockPointToDom`.
Block-local char/word/line-edge/find motions and word objects use the block
model's `{block, offset}` hot path (one O(block) read, no whole-document
table); line moves, paragraph/quote objects, line selections and search use
the line table. Line selections remember their endpoints in the adapter and
render through `lineContentStart/End`. The read side passes all 19 non-write
conformance cases in jsdom. Site boundary keys and the `selection.modify`
visual-line channel are still on the old surface; they join the rich adapter
when the command families migrate (3.4).

Unit suite: 43 files / 717 tests (4 capability skips). No production
behaviour changed.

**3.3 Rich adapter: writes (2 PRs).**
`replaceSelection`, `deleteSelection`, `deleteChars`, `deleteToLineEnd`,
`replaceChar`, `deleteLine`, `clearLine`, `openLine`, `put`, `indent`,
`promoteSoftLine`, `undo`, `redo`. This is where the structural knowledge
consolidates: block boundaries, unit content end, placeholder lines, pills,
Notion's `deleteLine`/`settleMs`, cc's token block, list indent keys, the soft
line promotion. Source material: the DOM branches of `edit.ts`, `put.ts`,
`indent.ts`, `soft_line.ts`, `visual/edits.ts`, `visual/line.ts`,
`sites/policies.ts`, `dom/keys.ts` and `DomSurface`.

**3.4 Command families (6 PRs).** Migrate in this order; each PR deletes the
listed branches and adds conformance cases.

| PR | Family | Files | Branch logic deleted |
|---|---|---|---|
| a | yank + motions | `yank.ts`, `motion.ts` | `kind === "dom"`, `keyOnlyInput`, `applyToElem` |
| b | `x`/`D`/`dd`/`cc` | `edit.ts` | DOM structural branches, `applyRegister`, `deletionOutcome` |
| c | `o`/`O`/`p`/`P` | `put.ts` | `putOverUnits` callers, `sessionFor(kind)` |
| d | visual char + line | `visual.ts`, `visual/{selection,line,edits,objects}.ts` | `lineSelections`/`activeLineSelection`, `visual_line_*`, DOM branches |
| e | operator | `operator.ts` | direct `blockCaret`/`selectedText`, `applyOperatorSelection` DOM paths |
| f | find + search | `find.ts`, `search.ts` | mirror branches, DOM move |
| g | indent + history | `indent.ts`, `history.ts` | Tab/Shift-Tab branches, selection guard split |

After (d), `visual/line.ts` is empty and deleted; after (e),
`applyOperatorSelection` is a 15-line helper over `selectionText()` +
`deleteSelection`; after (f), `find.ts`/`search.ts` have no substrate checks.

**3.5 Ace adapter (1 PR).**
Port `surface/drivers/ace.ts` to the verbs; `move`/`selectObject`/`search` use
the session text and `text.ts`, writes use `session.replace`; keep the
page-realm bridge and its caching/drop-on-failure rules.

**3.6 Mirror adapter (1–2 PRs).**
`src/editor/mirror.ts`: a windowed adapter over Docs' accessibility textarea.
- in-window motions and object selection use the mirrored text with arrow-key
  stepping (`moveMirrorTo` semantics);
- out-of-window motions delegate to the semantic key table in `sites/keys.ts`;
- `deleteLine`/`openLine`/`put`/`indent` prefer the site hook, then the key
  recipe;
- `search` declines (`capabilities.search: false`).

Delete `native_lane.ts`, `native_selection.ts`, `KeyOnlyInput`,
`nativeFallbacks` and the eight remaining key-only selection-shape checks.

**3.7 Resolution and the first command family landed next (2026-12-13).**
`editor/resolve.ts` resolves and caches one adapter per element: Ace (only
when the page-realm bridge proves it), the Docs mirror, the rich adapter for a
readable contenteditable caret, then flat. During the migration
`CommandContext` briefly carried both the adapter and a legacy session; the
session is gone now and commands see only the adapter.

Motions, yank-to-line-end, `x`, `D` and `o/O/p/P` now run on adapter verbs.
The rich adapter's line motions use `selection.modify` plus the site boundary
key, and document/paragraph walks try `siteMotionTarget`/`setSiteCaret` before
the block model, restoring the Notion behaviour. A layout-free realm falls
back to the shared line model. Open-line and linewise put reuse the existing
proven page-key recipes (`openLineRich`, `putRichLinewise`) behind the adapter,
so the soft/paragraph newline and site behaviour stay byte-identical.

**Final metrics.** Substrate checks in command modules **257 → 0**,
`sessionFor` **80 → 0**, `surfaceFor` **51 → 0**, `keyOnlyInput` **21 → 0**,
native fallbacks **11 → 0**, `execCommand` outside adapters **31 → 0**.
Unit suite **36 files / 456 tests** (6 capability skips); full matrix
710/710, all 58 e2e suites / 317 tests and production smoke 16/16 green.

**Visual, operator and find are landed on the adapter (2026-12-13).** A first
port exposed 43 real old-behaviour quirks; the five contract extensions it
needed are now in place and the family was retried successfully:

1. **Rich code-span object.** `code_span` is a `TextObject`; the rich adapter
   reuses `visualBackticks`'s `<code>`/`tt`/`span.code` path, while line
   substrates read a literal backtick pair.
2. **Operator-inclusive find.** A find motion carries `operator: true`; the
   shared line model selects the inclusive/exclusive range (`f`/`t` end after
   the target, `F`/`T` before the caret character).
3. **Line-selection direction.** The line model has a `reversed` flag, so `o`
   on one line flips the textarea direction and the rich selection; adapters
   persist it with the line endpoints.
4. **Linewise visual put.** `replaceSelection(text, registerLinewise)` keeps
   the first line's block: a linewise register replaces the touched units, a
   charwise register becomes the first line's text, and the whole-document
   case still leaves an insertion point.
5. **Change caret.** `deleteSelection(..., keepCaret)` restores the exact
   change start (including an inline-mark boundary) after a page-settled
   delete; plain deletes leave the page's caret.

The migration also pinned the site quirks the first retry found: Docs'
key-only mirror renders line selections with text endpoints, Notion's
multi-root scope shares visual-line state across leaf adapters, pill/token
selections use the native atom delete, and `dd` keeps a block's hard-break
line inside its paragraph. The gate set is now green: all 30 operator/visual/
find/change suites (152 tests), the full 58-suite / 317-test e2e tier, the
710-case sandbox matrix and the 16-test production smoke.

**Search, history and deletion are landed (2026-12-13).** Search selects
through the adapter and keeps prompt-match pinning in the boundary module;
history uses the rich adapter's site-hook → model-chord → native cascade.
`src/editor/rich_dom.ts`, `rich_objects.ts` and `rich_soft_line.ts` now own
the page-native recipes. The rich adapter itself is split by concern: `rich.ts` is a thin contract facade over
`rich_state` (projection/rendering), `rich_motions`, `rich_writes` and
`rich_lines`. Focused jsdom suites cover those modules plus `rich_objects`,
`rich_dom` and `rich_soft_line`.

`MirrorAdapter` was retired once Docs was confirmed to use an off-screen
contenteditable target, which the rich adapter's key-only mode serves. A
key-only text input now resolves to `null` rather than flat-editing its
windowed value.

The entire legacy layer is deleted: `src/vim/surface/**`,
`editor_session.ts`, `native_lane.ts`, the old `visual/**`, `operator.ts`,
`find.ts`, `edit.ts`, `indent.ts`, `soft_line.ts`, `put.ts` helpers and
`yank.ts`. The Ace page-realm bridge moved to `editor/ace_surface.ts`; the
Snapshot/LineSpan types moved to `vim/snapshot.ts`; text span math moved to
`vim/textspans.ts`. `vim/search.ts` and `vim/history.ts` remain as explicit
DOM boundary helpers (prompt pinning and the restored-selection guard).
`dom.ts` stays a narrow barrel over `dom/model.ts` and `dom/keys.ts`.

`tests/architecture.test.ts` now enforces zero command-module substrate
checks, zero imports of the retired layer, and the narrowed `siteKeyOnly`
and `isContentEditable` boundaries. The old unit suites for the deleted
modules were removed; the adapter conformance suite and the e2e matrix are
the behaviour spec.

Gate per PR: `npm run typecheck`, `npm test`, focused e2e; matrix shards for
the affected sandboxes. Phase gate: full matrix, smoke, no metric regressions.

**3.3 is landed (2026-12-13).** The rich adapter's write side now runs the
page-first cascade: site insert/replace hooks, then `execCommand`, then the
accessibility `beforeinput` channel; deletes use `deleteRichSelection` with
the site settle window. `x`/`D`/`r` replace char ranges; `dd` and visual-line
delete remove whole line units and prefer the site `deleteLine` hook; `cc`
clears the line content; `o`/`O` use the site open-line hook, `insertParagraph`
or a synthetic Enter; linewise put opens each line through the same channel.
`promoteSoftLine` is wired to the rich adapter. `indent` still declines
(`capabilities.indent: false`) and history remains `"none"` (the page owns
undo/redo; the history command keeps its own cascade). The adapter passes all
29 applicable conformance cases in jsdom; indent and editor-history remain
skipped.

Remaining rich refinements, tracked for the command migration: site boundary
keys for `j`/`k`, the `selection.modify` visual-line channel, list indent keys,
and page-specific open-line/linewise-put behaviour under the e2e sandboxes.
These are behaviour-preserving moves of existing code, not new design.

**3.5 and 3.6 are landed (2026-12-13).** `editor/ace.ts` projects the
existing page-realm `AceSurface` into the shared `LineEditor` and applies its
`TextEdit` through `surface.apply`, so Ace's session and undo manager stay
authoritative. It passes all 29 applicable conformance cases; the page-realm
double has no undo manager, so editor-history is exercised by the sandbox
matrix. The Ace surface's bridge moves into the adapter when the old surface
layer is deleted in 3.7.

`editor/mirror.ts` composes the flat adapter for reads/writes and adds the
Docs channel: in-window motions use arrow keys (one per character), off-window
motions dispatch the semantic key recipe, and edits prefer the site hooks
(`deleteLine`, `openLine`, `replaceText`) before the mirror edit. It declares
`search: false`, `history: "keys"`, and passes all 25 applicable cases; the
double simulates the page's arrow/Home/End chords. Search, paragraph objects,
indent and undo stay skipped there; the Docs e2e sandbox remains the real gate.

Unit suite: 45 files / 779 tests (12 capability skips). Production behaviour
is still unchanged; the adapters are not wired.

### Phase 4 — Settings schema (1–2 PRs)

One descriptor table drives `DEFAULT_SETTINGS`, `sanitizeSettings` and the
options form. `options.ts` keeps the site-rule editor, custom CSS and playground
but loses its per-field wiring. Gate: settings unit suite, options/playground
e2e.

### Phase 5 — Vocabulary cleanup (1–2 PRs)

- Parameterise text objects and line motions; retire generated command names.
- Derive keycast labels and `COMMANDS.md` sections from command descriptors.
- Optional: fold `char` mode into a single pending state (keep the badge name).

Gate: endpoint matrices, command docs regenerated.

### Phase 6 — Docs and cleanup (1 PR)

Rewrite `docs/ARCHITECTURE.md` around adapter v2; mark
`EDITING_SURFACE_TARGET.md` as historical; update `ROADMAP.md`,
`DEVELOPMENT.md` and the test-tier map; delete the metrics allowlist.

## 6. Targets

Measured by `npm run metrics` on the final tree.

| Metric | Baseline (2026-12-13) | Target |
|---|---:|---:|
| Substrate checks in command modules | 257 in 14 of 18 files | 0 |
| `keyOnlyInput` call sites | 21 | 0 |
| `execCommand` outside adapters | 31 in 6 files | 0 |
| `sessionFor` call sites | 80 | 0 |
| Line-model helper files | 4 | 1 (`text.ts`) |
| `CommandMeta` entries | 42 → 0 (Phase 1) | 0 |
| Native fallback entries | 11 | 0 (mirror adapter) |
| Registered commands | 82 | ≤ 60 |
| `visual_line_*` commands | 13 | 0 (aliases retired) |
| Contract members with no production consumer | 7 | 0 |
| Unit suite | 770 tests (594 before Phase 0) | ≥ 770 |
| Matrix | 710 cases, 0 bug / 0 gap | 0 bug / 0 gap |
| Smoke | 16/16 (19/19 with Tridactyl) | unchanged |

Line count is not a gate. The gate is "one implementation per behaviour":
after Phase 3 there is exactly one place that deletes a line, one that selects
a paragraph, one that moves a word, and one that runs a page's insert cascade.

### Baseline detail (Phase 0)

`npm run metrics` on the starting tree:

- **Command modules:** 18. **Substrate modules (allowed):** 13.
- **Substrate checks in command modules:** 257, concentrated in
  `visual/edits.ts` (64), `put.ts` (35), `visual/objects.ts` (25), `edit.ts`
  (22), `soft_line.ts` (18), `visual/line.ts` (16).
- **Resolution leak:** 80 `sessionFor` sites, 21 `keyOnlyInput` sites,
  2 `surfaceFor` sites.
- **Write leak:** 31 `execCommand` calls outside the surface drivers.
- **Dead contract:** the six speculative capability fields (`freshness`,
  `identity`, `windowed`, `selectionDirection`, `wrapping`, `nativeInput`) and
  `snapshot.units()` have zero production consumers; `transaction()` and
  `apply(plan, expect)` are passthroughs only.
- **Vocabulary:** 82 commands and 11 native fallbacks since Phase 1 (42
  `CommandMeta` entries before it), 13 `visual_line_*` commands.
- **Line models:** `text.ts`, `surface/textspans.ts`, `dom/model.ts`, plus the
  line plans in `edit.ts`.

The `DEBT` tables in `tests/architecture.test.ts` pin these counts per file;
the lists are a ratchet that may only shrink.

## 7. Test plan

- **Adapter conformance** (`tests/adapter_conformance.ts`): every verb against
  the fake, plus the flat and rich adapters, with the same cases. Includes
  counts, linewise selection, `cw` bounds, paragraph blocks, `settled` writes
  and undo grouping.
- **Command-tier tests**: real commands over `FakeAdapter`, asserting verb
  calls and outcomes. This replaces the current dual-path command tests and is
  only possible because the adapter is explicit (D7).
- **Parser tests**: pure `(state, key) → action` table, including multi-key
  prefixes, counts, insert escape, release and unmapped keys.
- **E2E matrix**: unchanged; add cases for the accepted behaviour changes
  (document-end line count, `dd` on the last line, `cc` on an empty line,
  linewise `p` at the end, `V` + `o` + `d`, Docs mirror motions).
- **Smoke**: unchanged; it is the packaging and real-profile gate.
- **Architecture tests**: hard gates from Phase 0, allowlist shrinking to empty
  at 3.7.

## 8. Risks

| Risk | Mitigation |
|---|---|
| Rich-editor regressions | Family-sized PRs; matrix shards per sandbox; no behaviour change in the same PR as a move |
| Async writes change timing | One `EditResult` shape; `cc`/`o`/`dd` focused tests; smoke |
| Line-convention change breaks edges | Explicit matrix cases; expectation updates reviewed as behaviour changes |
| Notion re-render invalidates line selections | The rich adapter owns line-selection bookkeeping internally (the old `LineSelection` knowledge), with a regression suite |
| Mirror adapter cannot express a motion | `capabilities.search/linewise` decline honestly; no command branch |
| Ace bridge instability | Port last; existing `surface_ace` tests become adapter conformance |
| Dual path outlives the migration | Metric allowlist shrinks per PR; Phase 3 gate requires it empty |
| Scope creep | Hard fence: no CM6/Monaco, no `:`/macros/dot-repeat/marks, no typeahead queue, no new UI |

## 9. Non-goals

- A code-editor driver beyond the existing Ace one (CM6/Monaco) — the contract
  must make it a single-file addition, but it is not in this plan.
- `:` ex commands, macros, dot-repeat, marks, named registers.
- Notion typeahead queue / caret guard.
- MV3, background script, permissions or network changes.
- Any user-facing feature not listed in §4.

## 10. Definition of done

- Command modules contain no substrate check, no DOM import, no
  `execCommand`, no `getSelection`, no site-policy import.
- `src/vim/surface/**`, `editor_session.ts`, `native_lane.ts`,
  `native_selection.ts` and the `nativeFallbacks` table are gone.
- Exactly one implementation of each structural behaviour lives in an adapter.
- `npm run typecheck`, `npm test`, `npm run e2e`, `npm run test:e2e`,
  `npm run lint` and `npm run metrics` are green; the matrix is still
  `0 bug / 0 gap`.
- `ARCHITECTURE.md` describes the as-built adapter v2, and this plan is marked
  closed with its outcome table.

## 11. Tracking

| Phase | Status | Evidence |
|---|---|---|
| 0 Baseline and guardrails | landed | `scripts/architecture-metrics.mjs`, `npm run metrics`, `DEBT` ratchet in `tests/architecture.test.ts`, baseline in §6 |
| 1 State and outcomes | landed | one `VimState`, `vim/command.ts`, typed command layer, `tests/command_outcomes.test.ts`, 14 focused e2e suites green |
| 2 Shell and overlay | landed | `shell/parser.ts` + `shell/lifecycle.ts`, `overlay.ts`, `tests/parser.test.ts`, focused e2e green |
| 3 Adapter v2 | landed | all adapters + conformance; every command family on adapter verbs; legacy surface/session/native lane deleted; 0 command substrate checks; full e2e/matrix/smoke green |
| 4 Settings schema | proposed | descriptor table, options e2e |
| 5 Vocabulary cleanup | proposed | registry ≤ 60, generated labels |
| 6 Docs and cleanup | landed | `ARCHITECTURE.md` rewritten for adapter v2, `DEVELOPMENT.md` counts updated, this plan closed |
