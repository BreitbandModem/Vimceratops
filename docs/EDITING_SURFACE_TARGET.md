# Editing surface: review and target design

Status: implemented through M4 as of 2026-12-13. This document is the design
record and the migration history, not the current runtime description. The
as-built architecture is in [ARCHITECTURE.md](ARCHITECTURE.md); the remaining
implementation gaps and their ordered plan are in
[IMPLEMENTATION_PLAN.md](IMPLEMENTATION_PLAN.md). Snapshot of the original
design: 2026-12-12.

This document does four things:

1. **Verifies** the proposal's claims against the codebase and the
   [editor-adapter](https://github.com/tridactyl/editor-adapter) source.
2. **Challenges** the ideas where they conflict with what the current engine
   has already proven, or with each other.
3. **Designs the target architecture from scratch** — one contract, one
   mechanism for page truths, one capability vocabulary — with a migration
   that starts from the final contract so nothing is implemented twice.
4. **Records the maintainer decisions** (2026-12-12) that close the design's
   open questions: Notion deprioritised, high redesign appetite, no
   upstreaming (§7).

## Contents

- [1. Verification](#1-verification)
- [2. What the proposal gets right](#2-what-the-proposal-gets-right)
- [3. Challenges](#3-challenges)
- [4. Target architecture](#4-target-architecture)
- [5. Migration](#5-migration)
- [6. Answers to the proposal's open questions](#6-answers-to-the-proposals-open-questions)
- [7. Decisions](#7-decisions)

## 1. Verification

The proposal's factual claims were checked against the code and the upstream
package. They hold:

| Claim | Verdict | Evidence |
| --- | --- | --- |
| editor-adapter's interface is whole-buffer + collapsed caret, promise-based | ✅ | `AbstractEditor.ts`: `getContent`/`setContent`/`getCursor`/`setCursor`/`getLanguage`, all `Promise` |
| The façade removes exactly what Vim needs (ranges, direction, undo grouping) | ✅ | No selection parameter anywhere; `setCursor(line, column)` is a collapsed caret |
| Vimceratops already uses a safer realm pattern than editor-adapter | ✅ | `dom.ts` `pageKeyDispatcher`/`pageInputDispatcher`: static functions, `wrappedJSObject.eval`, per-window `WeakMap` cache — vs `index.ts` `executeInPage`, which injects a `<script>` into `document.head` (CSP-unsafe) |
| Tridactyl has exactly one consumer (`:editor`) | ✅ | only import: `src/excmds.ts:333` (`getEditor`), its generated content copy, and a jest mock |
| The generated `index.js` is stale and contains the `vmView` typo | ✅ | `index.js:114` uses `elem.vmView.view` |
| Ace's `notApplicable` families are channel limitations, not editor limitations | ✅ | `e2e/sandboxes/registry.ts` lists 15 `notApplicable` entries + 16 `skip` ids, every reason naming the hidden-textarea mirror |
| "Production drives the DOM while tests assert a model" | ✅ | Sandbox contract (`docText`, `selectionJSON`, `placeAt`, `reset`) vs the engine's delegation cascade |
| The Docs key recipe and Notion async commit are page truths, not editor APIs | ✅ | `sites.ts`: `keyOnly: true`, `settleMs: 80`; `dom.ts` header |

Two things the proposal *understates*:

1. **The engine is closer to the target contract than the staging plan admits.**
   `editorText(e)` already is a whole-document snapshot — `{ text, blocks,
   blockStarts }` with `globalPoint`/`globalPointToDom` offset mapping — and it
   is *deliberately* used in exactly two command paths (`dom.ts:820`
   bracket/quote pairs, `search.ts:147` search). `BlockCaretModel`,
   `EditorLine`, `editorParagraphs` and `notionUnits` are the rest of a
   snapshot API, minus the name. The migration is a re-keying of existing
   projections, not a new read path.
2. **The migration surface is measurable, and smaller than "largest refactor"
   suggests.** `isContentEditable` branching appears ~62 times across 13 engine
   modules (27 in `visual.ts` alone), plus ~90 uses of the input/textarea
   predicates. That is the entire branching surface a surface layer must
   absorb — large, but bounded and e2e-guarded case by case.

## 2. What the proposal gets right

These carry into the target design unchanged:

- **Do not build on editor-adapter as it exists.** The interface mismatch is
  structural: a whole-buffer round trip (`:editor`'s design pressure) cannot
  express live ranged edits, selection direction or undo grouping.
- **Lane, not replacement.** The DOM path and the native key channel stay the
  default and the only insert/IME route. Nothing about the key pipeline,
  modes, router semantics or UI must change.
- **The profile-not-copy argument (§5.6).** Per-editor *copies* of
  `deleteRichSelection`/`keepChangeCaret`/the fallback chain would duplicate
  the most bug-prone code in the engine. One DOM driver plus declarative
  profiles is correct, and the escalation rule (different API → driver; same
  calls, different order → profile; different meaning → engine) is the right
  taxonomy.
- **Realm discipline (§5.4).** Static functions via `wrappedJSObject.eval`,
  primitives across the boundary, per-window caching, fallback on failure.
  This mirrors the proven `dom.ts` pattern exactly.
- **UTF-16 code-unit offsets.** Same unit as `selectionStart`, `text.ts` and
  CM6.
- **The package boundary (§8.1).** Primitives and model drivers could be
  shared; the flat/DOM drivers, profiles and Vim semantics cannot. Upstreaming
  is gated on governance (tests, CI, releases) — correct, and the current state
  of the package (stale `index.js`, no npm release, git-commit pinning) shows
  the gate is not yet passable. (Parked by decision D3 — see §7.)
- **Reachability realism.** Rich-text frameworks without DOM handles stay out
  of scope; finders decide; "medium-high stability at best" is honest.

## 3. Challenges

### C1. Two page-truth mechanisms, one job

The proposal keeps `SitePolicy` *and* adds `SurfaceProfile`, with overlapping
membership, and defers the collision to an open question (§11.5). The overlap
is not hypothetical — it is the entire edit-application seam:

| Today (`SitePolicy`) | Proposal (`SurfaceProfile`) |
| --- | --- |
| `notionUnits` | `units(elem)` |
| `notionDeleteLine` | `deleteUnit` hook |
| `docsHistory` / `jiraHistory` | `history` channel |
| `docsOpenLine` | `openLine` hook |
| `notion settleMs: 80` | `settleMs` |
| `aceDeleteLine` | `deleteUnit` hook |
| `keys`, `preferKeys`, `keyOnly` | `channels` + `nativeKey` |

Two vocabularies for "how an edit reaches this page" means two places to look
when Notion breaks, two precedences to reconcile, and the escalation rules of
§5.6 silent on which mechanism wins when both apply. The observation that
dissolves the question: **today's engine already has a per-editor "surface" —
flat (`value` + offsets) or DOM (block model) — and `SitePolicy` is already
its profile.** `keyOnly` is a profile whose only channel is native keys. The
target should make that implicit structure explicit and have exactly one
mechanism (§4.5); `sites.ts` shrinks to what is genuinely site knowledge:
match predicates and key recipes.

### C2. The universal snapshot prices the DOM substrate by the model substrate's economics

The greenfield contract makes `snapshot(): { text, lines, units }` the
universal read path. But the current engine's core performance invariant
(`dom.ts` header) is *"one TreeWalker pass — O(block), with no whole-document
selection renders"*, and the whole-document projection is deliberately
confined to the two cross-block semantics (search, bracket/quote pairs). A
contenteditable page with 10k blocks must not pay a whole-document TreeWalker
per motion. Flat and model substrates can afford whole-text snapshots — a
string read; the DOM substrate cannot.

The fix is not a second contract but a **lazy snapshot** (§4.3): the caret's
block is materialised eagerly (the O(block) hot path), whole-text/lines/units
are memoised on first access — the engine touches them only where it today
calls `editorText`. The contract keeps one shape; the economics stay
per-substrate.

### C3. The plan of record and the appendix disagree — and phases 1–2 would pay for it

§5.2 stages `EditorModel` (method-style: `getText`, `replaceRange`, …);
the appendix targets `snapshot`/`apply(EditPlan)`/versions/capabilities, and
its build order is *"the opposite of the staged migration"*. Building Ace on
§5.2 first means implementing the Ace driver twice: once against the
method-style lane, then again when the surface converges on the appendix
contract.

The contradiction is resolvable because the two shapes are related: the
§5.2 methods are derivable (`getText() ≡ snapshot().text()`,
`replaceRange(f, t, s) ≡ apply({ from: f, to: t, text: s })`). Rule: **write
the driver against the final contract once; provide method-style sugar in
the engine** for call sites that read better that way. Then the staging
question stops being "which contract" and becomes only "which order" (§5).

### C4. Versioning is model-lane complexity — scope it there

`expectedVersion`, retry-on-stale, and fallback exist to solve a problem the
DOM path does not have. Today's engine never caches document state; it
re-derives per command and delegates, so the page is always right. Stale-state
bugs appear exactly when a model adapter introduces engine-side cached text.
Every target editor has a change signal (Ace `session.on("change")`, CM6
`updateListener`, Monaco `onDidChangeContent`), so the version is cheap to
maintain — but it should be a *model-driver capability* (`freshness:
"versioned"`), not a cross-cutting engine protocol. Flat and DOM drivers
declare `freshness: "always"` and the engine treats their snapshots as
authoritative per command, as it does today.

### C5. The dangerous finder failure is success against the wrong instance

The risk table covers finder drift as *throw → decline → fallback*. The worse
mode is **wrong-but-plausible**: `ace.edit(el)` resolving a different editor
after a re-render, a detached CM6 view, `Monaco.getEditors()` returning the
first of many. A finder that returns a working-but-wrong model produces
silent wrong edits, which no fallback catches. (editor-adapter's own Ace
finder reads a non-standard `elem.aceEditor` property before falling back to
`ace.edit(el)` — evidence that finder code drifts independently of editor
APIs.) The contract needs an **identity probe**: on first use per element,
the driver must prove the model belongs to the element (round-trip a cheap
read and compare against a DOM-visible probe, or check a back-reference both
ways), and the resolver must invalidate on disconnect/re-render. §4.6.

### C6. `settleMs` should become a first-class settle signal, not stay a knob

The proposal keeps `settleMs` as profile data (correctly diagnosing Notion's
async commit) and adds `settled?: Promise<void>` in the appendix. But the
80 ms sleep is a *heuristic for an observable event*: Notion commits by
mutating the DOM. The DOM driver can implement `settled` as
**first-mutation-or-timeout** (a scoped `MutationObserver` armed by `apply`,
with the profile's `settleMs` as the timeout guard). That is strictly better
than sleeping a fixed budget: no lost edits on slow pages, no wasted latency
on fast ones, and it also retires the soft-line `pressWithPause(80)` hack in
the e2e session where the engine is the writer.

### C7. "Ace is the largest documented gap" conflates matrix completeness with user value

The gap is largest in the *coverage matrix*; whether it is largest in the
user base is unmeasured, and the roadmap's own principle is demand-driven
editor work ("Tier 3 only when a real target site needs them", CM5 deferred
until a real target appears). Meanwhile the roadmap's actual *next up* is the
Notion measurement gate — which the adapter plan does not accelerate at
all. Ace is the right **pilot** (synchronous API, stable finder, biggest
matrix closure), and CM6 is where field value is (GitHub, Stack Overflow,
 countless docs sites). The honest framing: this layer is a *code-editor*
story plus an internal-architecture cleanup; Notion and Docs remain
page-truth problems addressed by profiles and key recipes, and their work
is orthogonal. Sequencing should say so explicitly rather than let matrix
completeness impersonate user demand.

### C8. Three testing vocabularies would drift; the repo already has one

The proposal adds a conformance suite next to the unit suite and the matrix.
The repo already has a capability vocabulary — `e2e/sandboxes/capabilities.ts`
(77 capabilities, every command declared) policed by
`tests/matrix_coverage.test.ts`, which fails on unexplained gaps *without a
browser*. A parallel conformance vocabulary would drift from it within a
release. Target: **capability ids are the single vocabulary**. Conformance =
the same capability tests run against a `FakeSurface` (unit tier) and against
each real driver (sandbox tier); the coverage gate keeps policing the
declarations; `notApplicable` rows keep needing reasons. No new taxonomy.

### C9. Two loose ends

- **Multi-root units.** Notion's visual-line spans multiple editable roots
  (`LineSelection { root, multiRoot }`). The appendix's `LineSpan` is
  single-root by construction. `UnitSpan` must be allowed to span roots on
  the DOM substrate, or whole-document visual-line on Notion-shaped surfaces
  becomes unrepresentable.
- **`CommandMeta.native` and the router's keyOnly branch** are edit-channel
  knowledge living outside the engine's command implementations. In the
  target they become ordinary channel data (`nativeKey` + profile key
  recipes); the router stops knowing `siteKeyOnly`, and `dispatchSiteKey`
  becomes the last channel in `apply`, not a router special case.

## 4. Target architecture

### 4.1 Restating the current architecture in target terms

The from-scratch design starts from one observation verified above: **every
editor the engine handles today already has an implicit editing surface.**

- Flat substrate: `input.value` / `textarea.value` + `setSelectionRange`.
- DOM substrate: the block model — select a range, delegate the edit through
  the page's own channels.
- A profile per tricky page (`SitePolicy`) choosing channels and keys.
- `keyOnly` = a profile whose only channel is native keys.

The target makes the surface explicit, gives it one contract, and adds the
missing third driver family — editor models (Ace, CM6, later Monaco). The
model lane of the proposal is therefore not a new lane: it is a new *driver*
plugged into a seam the engine already navigates implicitly.

Design goals:

1. The engine never learns *which* editor it is talking to — it consumes
   snapshots and applies plans. (Today: ~62 `isContentEditable` branches.)
2. Delegation stays the write model: the page's model, handlers and undo stack
   remain authoritative; the surface only decides the channel.
3. Page truths (async commit, key recipes, history ownership, structural
   deletes) are data + small hooks in one place — the profile.
4. The O(block) DOM invariant survives (C2).
5. Every layer can decline: driver → null, profile hook → false, apply →
   stale/rejected → the next channel or the native-key floor.
6. Insert mode, IME and autocomplete never touch the surface.
7. One testing vocabulary: capabilities, over a fake in unit tier and over
   real drivers in the sandbox tier.

### 4.2 Component shape

```mermaid
flowchart TD
    ENG["engine: modes, motions, operators,<br/>visual, registers, CommandMeta"] -->|"Snapshot queries"| SUR["EditingSurface<br/>one per active editor"]
    SUR -->|"snapshot() / apply(plan)"| DRV
    subgraph DRV["drivers — per substrate"]
        FLAT["flat<br/>value + selectionStart"]
        DOM["dom<br/>Selection + block model +<br/>beforeinput / execCommand / keys"]
        MODEL["model<br/>Ace session / CM6 state<br/>(identity-probed, versioned)"]
    end
    DRV -.->|"channel order, hooks, units,<br/>settle, key recipes"| PROF["profiles — per page/editor<br/>jira, notion, docs, ace, quill…"]
    PROF -.->|"match predicates + key recipes<br/>stay in sites.ts"| SITE["sites.ts (shrunk)"]
    DOM --> PAGE["contenteditable frameworks"]
    FLAT --> FIELD["input / textarea"]
    MODEL --> API["editor API via realm bridge"]
```

### 4.3 The contract

Offsets are UTF-16 code units. One object, two sides, as in the appendix —
with two amendments from the challenges: the snapshot is **lazy** (C2), and
capabilities carry the freshness/identity/windowed facts (C4, C5).

```ts
type Offset = number // UTF-16 code unit, 0..text.length

interface EditingSurface {
    readonly id: string
    readonly capabilities: SurfaceCapabilities

    /** One immutable read per command. Cheap by construction: only the
     * caret's block is materialised eagerly; everything else memoises. */
    snapshot(): Snapshot

    /** One engine edit, applied through the profile's best channel,
     * undo-grouped, with the selection from plan.select. */
    apply(plan: EditPlan, expect?: number): ApplyResult

    setSelection(anchor: Offset, head?: Offset): boolean
    focus(): void
    reveal(offset: Offset): void
    undo(): boolean
    redo(): boolean
    /** One undo unit across several applies (3p; dot-repeat later). */
    transaction<T>(label: string, fn: () => T): T
    /** Native-key escape hatch: the page's own handler must apply it. */
    nativeKey?(spec: KeySpec): boolean
}

interface Snapshot {
    readonly version: number
    readonly selection: { anchor: Offset; head: Offset } // direction kept
    /** The caret's block — the O(block) hot path. Pre-materialised. */
    readonly caretBlock: BlockView
    /** Whole-document plain text. Memoised; the engine reads it only for
     * cross-block semantics (search, matching %, quote/paren objects). */
    text(): string
    /** Logical line spans over text(). Memoised. Hard breaks are \n. */
    lines(): LineSpan[]
    /** Structural units; may span multiple roots (Notion). Optional. */
    units(): UnitSpan[]
}

interface BlockView {
    readonly text: string     // block-local, hard breaks as \n
    readonly caret: Offset    // caret offset within the block text
    readonly from: Offset     // block extent over the whole-editor text()
    readonly to: Offset
}

interface LineSpan { from: Offset; to: Offset; next: Offset }
interface UnitSpan { from: Offset; to: Offset; kind: "block" | "item" }

interface EditPlan {
    from: Offset
    to: Offset
    text: string
    select?: { anchor: Offset; head?: Offset } // in the *new* text
    kind?: "replace" | "linewise" | "block"     // channel hint, never semantics
    label?: string                              // "d2w" — undo group, diagnostics
}

type ApplyResult =
    | { applied: true; version: number; settled?: Promise<void> }
    | { applied: false; reason: "stale" | "unsupported" | "rejected" }
```

As built, the contract also carries `id`, an optional
`setCaretInBlock(block, offset)` (the block-local hot-path amendment from
M3b), and a `BlockView.id`/`BlockRef` pair. The authoritative source is
`src/vim/surface/contract.ts`; the snippet above is the design shape. The
surface-level `nativeKey` was removed on 2026-12-13: the session's site-key
lane owns the key-only fallback, and no surface driver had a production
consumer for it. `transaction` remains as a documented pass-through on the
stateless flat/DOM drivers; FakeSurface models real grouping for the future.

```ts
interface SurfaceCapabilities {
    substrate: "flat" | "dom" | "model"
    /** Model drivers maintain a version from the editor's change signal;
     * flat/dom are always fresh, as today. */
    freshness: "always" | "versioned"
    /** Identity was proven by a first-use probe; re-probed on re-render. */
    identity: "none" | "probed"
    /** The visible DOM text is a partial window (Ace textarea, Docs mirror):
     * offsets are still whole-document, the DOM is not. */
    windowed: boolean
    /** Who owns undo. */
    history: "editor" | "execCommand" | "keys" | "none"
    /** Direction-representable selection (visual swap needs it). */
    selectionDirection: boolean
    units: boolean
    /** Soft-wrapped rendering; logical lines are still lines(). */
    wrapping: boolean
    /** Where insert mode and nativeKey land. */
    nativeInput: "element" | "hidden" | "none"
}
```

The pieces earn their place:

- **Lazy snapshot** preserves the O(block) invariant inside a
  whole-document-looking contract. `text()` for the DOM driver is a memoised
  `editorText()` — which already exists; nothing new is invented on the read
  side.
- **`caretBlock.from/to`** give the engine whole-document coordinates for the
  hot path without forcing whole-document reads.
- **`settled`** is uniform: DOM drivers implement it as
  first-mutation-or-timeout (C6); model drivers resolve it immediately; the
  engine awaits it before re-snapshotting for follow-ups.
- **`windowed`** is the honest encoding of what `keyOnly` lies about today:
  offsets are whole-document, but the *DOM-visible* text is not, so
  DOM-derived checks are invalid and native keys are the write channel.
- **`transaction(label)`** groups multi-apply sequences into one undo unit
  (counted `dd` today, `3p`, dot-repeat later).

### 4.4 Channels: precedence becomes data

The proposal's unresolved "model first or site hooks first" question
dissolves if the model API is **a channel like any other**, ordered by the
profile:

```ts
type Channel = "model" | "hook" | "beforeinput" | "execCommand" | "keys"

interface SurfaceProfile {
    id: string
    /** Host checks live here, as today (isJiraEditor, notion match). */
    match?(elem: HTMLElement): boolean
    /** Channel order per operation. Precedence is profile data. */
    channels?: Partial<{
        insert: Channel[]
        delete: Channel[]
        history: ("model" | "chord" | "execCommand" | "recipe")[]
    }>
    /** Structural overrides where the generic applicator is wrong. */
    hooks?: Partial<{
        deleteUnit(surface: EditingSurface, unit: UnitSpan): boolean
        openLine(surface: EditingSurface, before: boolean): boolean
        indentLine(surface: EditingSurface, delta: number): boolean
        replaceText(surface: EditingSurface, offset: Offset, text: string): boolean
    }>
    units?(elem: HTMLElement): UnitSpan[] | null
    /** Settle policy: mutation signal + timeout guard. */
    settle?: { signal: "mutation" | "timeout"; ms: number }
    /** Key recipes for the native-key floor (Docs). */
    keys?: Partial<Record<SemanticKey, SyntheticKey | SyntheticKey[]>>
}
```

Worked examples — all current behaviour, restated:

| Profile | `delete` channels | `history` channels | Notes |
| --- | --- | --- | --- |
| Ace today (before a driver exists) | `["keys"]` | `["chord"]` | the `windowed` flat surface — identical to today's `keyOnly` |
| Ace with the model driver | `["model"]` | `["model"]` | `aceDeleteLine` retires: `dd` is a plain range replace |
| Notion | `["beforeinput", "execCommand"]` + `deleteUnit` hook | `["chord", "execCommand"]` | settle: mutation + 80 ms guard |
| Jira | `["beforeinput", "execCommand"]` | `["chord", "execCommand"]` | the chord is `Ctrl+Y` — a history *recipe* |
| Docs | `["keys"]` + `openLine`/`replaceText` recipes | `["recipe"]` | key recipes stay; `windowed: true` |

The escalation rule from the proposal survives unchanged: **different API →
driver; same calls, different order → profile; different meaning → engine.**
But there is now exactly one place where "how an edit reaches this page" is
decided (C1).

### 4.5 What `sites.ts` became

The as-built answer turned out simpler than the proposal's two-mechanism
split: **`SitePolicy` never got a second vocabulary.** The edit hooks
(`history`, `openLine`, `insertText`, `replaceText`, `deleteLine`) are
called at their convergence points — the DomSurface driver's cascade and
the native lanes — so the C1 goal (one mechanism for page truths) was
satisfied by never introducing a `SurfaceProfile` beside `SitePolicy`.
What lives in `sites.ts`, and why it stays:

- **Match predicates** — host checks, `.ProseMirror` + `atlassian.net`,
  `[data-block-id]`, the Docs iframe class. They select the policy.
- **Key recipes** — the Docs accessibility sequence, Jira's redo chord,
  the generic semantic-key table. They feed `dispatchSiteKey` (the
  router's `meta.native` fallback) and the history cascade.
- **Edit hooks and the settle policy** — the profile's channels at the
  write convergence points, with `settleMs` as the settle-signal guard.
- `siteMotionTarget`'s unit-walk stays site-side: the units it walks are
  Notion's multi-root blocks, and a block lens that would genericise it
  is a future contract amendment with no current consumer (see the
  boundary section).
- Ace is gone entirely — its model driver owns its surface, and the
  flat driver refuses its mirror structurally.

### 4.6 Resolver and lifecycle

```ts
interface SurfaceDriver {
    id: string
    substrate: "flat" | "dom" | "model"
    /** Cheap structural match only — identity is proven in create(). */
    matches(elem: HTMLElement): boolean
    /** Null on any doubt, including a failed identity probe (C5). */
    create(elem: HTMLElement): EditingSurface | null
}
```

```mermaid
flowchart LR
    E["editor element<br/>(target.ts resolution, unchanged)"] --> R["surface resolver"]
    R -->|"try in order"| M["model drivers<br/>ace, cm6, monaco —<br/>finder + identity probe"]
    M -->|"no match / probe fails"| S{"element kind"}
    S -->|"input / textarea"| F["flat driver<br/>+ windowed profile if mirror"]
    S -->|"contenteditable"| D["dom driver<br/>+ block model"]
    F --> P["profile overlay<br/>jira / notion / docs / ace…"]
    D --> P
    M --> P
    P --> C["EditingSurface<br/>cached per element,<br/>invalidated on disconnect/re-render"]
```

- Model drivers run **before** substrate drivers (a code editor *is* a textarea
  or contenteditable; its DOM is a mirror).
- The identity probe runs once per element: a cheap round-trip (read through
  the model, compare against a DOM-visible probe; or a bidirectional
  back-reference check). Failure → `create` returns null → the substrate
  driver serves the editor exactly as today.
- Per-element caching with invalidation on disconnect (and, for model
  drivers, on version-mismatch that a re-probe cannot resolve).
- **As built (2026-12-13):** Ace caches per textarea in a `WeakMap` and drops
  the entry on any page-realm failure. Flat and DOM surfaces are constructed
  per call instead, because the engine's commands read the element afresh and
  per-call construction has no invalidation problem. The per-element cache
  above is therefore still a target, not the current lifecycle; making the
  surface command-scoped is the first workstream in
  [IMPLEMENTATION_PLAN.md](IMPLEMENTATION_PLAN.md).
- `target.ts`, the key pipeline, activation and release are untouched.

### 4.7 Realm discipline

The proposal's rules are endorsed as-is and match the proven `dom.ts` pattern:
compile static functions with `wrappedJSObject.eval`; never interpolate page
text; cross the boundary with primitives (`cloneInto` only for structured
results); cache per window; fall back on failure. No `<script>` tags — which
is precisely where editor-adapter's `executeInPage` would break on
CSP-protected pages. A Chromium port needs a MAIN-world script or a
`platform.ts` seam; that remains a roadmap portability item, unchanged.

### 4.8 What the engine stops and starts doing

| Today | Target |
| --- | --- |
| ~62 `isContentEditable` branches + ~90 predicate uses across 13 modules | consume `snapshot()`; produce `EditPlan`s |
| `find.ts:128` / `motion.ts:82` — `if (siteKeyOnly(e)) return moveMirrorTo(...)` | the surface is the model (or is `windowed`); `moveMirrorTo` retires for Ace |
| `router.ts` — `siteKeyOnly` branch, `dispatchSiteKey` | `apply()`'s `keys` channel, ordered by the profile |
| `CommandMeta.native` — key fallbacks declared in router metadata | channel/recipe data in the profile; the router forgets editors exist |
| `history.ts` cascade (site hook → chord → execCommand) | `history` channels + `undo()/redo()`; the restored-selection guard stays engine-side |
| `search.ts` / quote-pair paths call `editorText(e)` directly | `snapshot().text()` (memoised — same function underneath) |
| visual-line over `siteLineBlocks` / `blockLines` | `snapshot().lines()` / `units()`; multi-root allowed (C9) |

What does **not** change: the key pipeline, modes and transitions,
`CommandMeta` as the router contract, registers, `text.ts` (the pure core),
`target.ts`, UI/badge/keycast/commandline, the Tridactyl host interface,
insert mode, and every invariant in [ARCHITECTURE.md §5](ARCHITECTURE.md#5-design-invariants).

**As-built scorecard (2026-12-13).** The table above is the intended direction,
not the current state. In the tree today:

- Every **cascade-shaped** write channel is surface-served, and all flat and
  Ace reads are.
- The DOM's contract-shaped reads and writes are surface-served; the visual
  edit family and operator application remain the recorded native lane.
- The engine still branches on substrate, but the choice is explicit:
  `surfaceFor` is confined to the session, `siteKeyOnly` to
  `sites/policies.ts`/the flat driver, generic commands use `session.kind`,
  the recorded native lanes use `isDomEditor`, and `isContentEditable` is
  down to nine driver/helper occurrences. Two `applyToElem` calls and eight
  key-only selection-shape checks remain.
- `router.ts` no longer knows `siteKeyOnly`: its fallback calls
  `session.nativeKey`. `CommandMeta.native` is still router metadata; search
  already uses `snapshot().text()`.
- `sites/policies.ts` remains the single profile mechanism and keeps the unit
  walk, edit hooks and settle policy; the neutral key vocabulary lives in
  `sites/keys.ts`.

The implementation plan records how this gap was closed; the remaining
follow-up is Slice C (explicit session arguments).

The gap between this table and the tree is the subject of
[IMPLEMENTATION_PLAN.md](IMPLEMENTATION_PLAN.md); it is not a hidden
migration that is still in flight.

### 4.9 A command on the new path

```mermaid
sequenceDiagram
    autonumber
    participant R as Router
    participant E as Engine - d2w
    participant S as EditingSurface
    participant D as Driver

    R->>E: operator_apply w, count 2
    E->>S: snapshot()
    S->>D: caret block eagerly + version bump-check
    D-->>S: BlockView and selection with anchor and head
    E->>E: compute range over caretBlock.text<br/>(text.ts, pure)
    E->>S: apply EditPlan d2w - from, to,<br/>text empty, select anchor at from
    S->>D: first channel - model / hook /<br/>beforeinput / execCommand / keys
    D-->>S: applied, version
    S-->>E: applied (settled on async pages)
    E->>R: EditorOutcome -> register + mode transition (CommandMeta)
```

On an Ace surface, `apply` is one `session.doc.replace` inside an undo
group. On a contenteditable surface it is today's cascade, unchanged, behind
the same signature. The engine cannot tell the difference — that is the
point.

### 4.10 Testing

One vocabulary: the existing capability ids.

- **Unit tier**: `FakeSurface` implements the contract in memory; the engine's
  snapshot/plan code is tested against it exactly where it is today tested
  against jsdom shims (`installExecCommand` becomes a FakeSurface channel
  implementation). Capability-shaped conformance specs run here for every
  driver that can run headless.
- **Sandbox tier**: the existing matrix *is* the conformance suite for real
  drivers — the sandboxes already assert editor models (`docJSON`,
  `selectionJSON`). Landing the Ace driver means deleting the 15
  `notApplicable` rows and 16 `skip` ids, family by family; the coverage gate
  enforces that every removal has a passing case and every remaining exclusion
  has a reason.
- **Attribution switch**: a test-hook-only `surfaceLane: "auto" | "dom"` flag
  (the same mechanism as today's `blockUnmapped` test config) forces the
  legacy path so a regression is attributable to the lane; the registry keeps
  the `windowed` rows for as long as both lanes are possible.
  **Status:** not built. The switch remains a proposed mechanism; no production
  code reads it today.

The smoke tier runs unchanged — it tests the shipped zip, which by
construction exercises whichever lane the resolver picks.

## 5. Migration

Reconciled with the proposal's §7: the staging keeps its user-value ordering
(Ace early), but **every step targets the final contract** (C3), and the
biggest risk (the DOM migration) runs last, guarded by the full matrix.

**Status (2026-12-13):** M0, M1, M2, M3a–M3d-i and M4 have landed. M3d-ii was
removed (below). M5 (CM6) has not started and is demand-gated in
[ROADMAP.md](ROADMAP.md). The remaining work is implementation hardening, not
migration phases; see [IMPLEMENTATION_PLAN.md](IMPLEMENTATION_PLAN.md).

```mermaid
flowchart TD
    M0["M0 — contract + FakeSurface + capability conformance in the unit tier.<br/>The fake-backed tests become the engine's executable spec.<br/>No production change."] --> M1
    M1["M1 — flat driver + engine re-base on the contract (text.ts already pure).<br/>Motion / find / search land against FakeSurface first,<br/>then against the real flat driver."] --> M2
    M2["M2 — Ace model driver: finder, identity probe, version signal.<br/>Delete notApplicable families; aceDeleteLine + moveMirrorTo retire."] --> M3
    M3["M3 — DOM driver: wrap the algorithms in dom.ts,<br/>re-base the consumers. Large gated landings:<br/>reads, then writes, then visual last.<br/>Full e2e matrix gates each landing."] --> M4
    M4["M4 — profiles absorb SitePolicy edit hooks;<br/>settle signal replaces settleMs; router drops siteKeyOnly."] --> M5
    M5["M5 — CM6 driver (cmView / cmTile + probe).<br/>Monaco / Quill on demand, never speculative."]
    M5 -.-> PARK["Upstreaming: parked (decision D3).<br/>Revisit only with a second consumer<br/>and a contract that has survived a redesign."]
```

| Step | Gate | What retires |
| --- | --- | --- |
| M0 | `npm test` / `typecheck` clean; no production diff | — |
| M1 | plain-field suites green; module diffs show predicate uses dropping | first `isTextInput` branches |
| M2 | Ace matrix families restored; `u` after each operator is one step | `aceDeleteLine`, `moveMirrorTo`, Ace `keyOnly` |
| M3 | full matrix per landing; `0 bug, 0 gap` maintained | ~62 `isContentEditable` branches, landing by landing |
| M4 | site suites green; `sites.ts` shrinks to match + keys | `settleMs` → settle signal; `CommandMeta.native`; router's `siteKeyOnly` branch |
| M5 | CM6 matrix has no unexplained exclusions | CM6 `notApplicable` rows |

Two notes on ordering:

- **M1 before M2** because the flat migration is mechanical and small, and it
  gives the Ace driver an already-surface-shaped engine to plug into — the
  pilot then costs only the driver itself.
- **M3 last among the big steps** because it touches the hardest code
  (`dom.ts`, `visual.ts`) with zero user-visible change; it
  should start only after the contract has survived two substrates and one
  real model driver. Per decision D2 the landings are large (reads, writes,
  `visual.ts` last) rather than a module drip, because the FakeSurface spec
  carries most of the correctness in the fast unit tier; each landing is
  still individually gated by the full e2e matrix.

### 5.1 Stage re-cut (2026-12-12, after M2)

M1 and M2 landed reads on the flat and model substrates without touching a
single DOM lane. That makes the remaining work separable, and the original
one-block M3 ("DOM driver + all consumers") is re-cut into gated landings
that keep each diff reviewable — same design, same gates, sharper
boundaries:

- **M3a — writes on the proven substrates.** Every remaining *flat* write
  lane (edit, put, operator, yank, history, and the flat selection/write
  lanes of `visual.ts`) goes through `surface.apply`, which the conformance
  suite already specifies. Ace's writes then run on its model surface, so
  `keyOnly` finally flips off: `aceDeleteLine`, the Ace key recipes and the
  whole Ace `SitePolicy` retire, and the remaining ace matrix rows close.
  No DOM lane is touched.
- **M3b — the DOM driver, reads.** `DomSurface` wraps `dom.ts`'s block model
  behind the lazy-snapshot contract (caret block eager — the C2 invariant —
  whole-editor projections memoised). Scope is deliberately narrower than
  "all DOM read lanes": the block-local motion lanes (`vim_motion`,
  `moveWordStart`, the `selection.modify` dance behind `h`/`j`/`k`) stay on
  their native **BlockPoint** channels. Reading the code settled this: those
  lanes compute in `{block, offset}` space and walk blocks directly; forcing
  them through whole-document offsets would price every DOM motion at a
  whole-editor TreeWalker pass — the exact regression C2 exists to prevent.
  They are the DOM substrate's native channel (like insert mode's native
  keys), and re-unifying them waits for a concrete need (for example
  substrate-neutral visual-line over units) to justify a block-lens contract
  amendment. M3b migrates what is contract-shaped today — the driver
  (snapshot, whole-doc `setSelection`, block-scoped `setCaretInBlock`),
  search's contentEditable lane (already whole-doc) and find's DOM move
  case — plus the small contract amendment those need: an opaque
  `caretBlock.id` and the optional block-scoped caret write, implemented
  trivially by the flat and model drivers.
- **M3c — DOM writes (self-contained).** `DomSurface.apply` implements the
  rich cascade — select the plan range, then `deleteRichSelection`'s
  page-first channels (synthetic Backspace → `beforeinput` → `execCommand`)
  for deletes and the insert cascade (`siteInsertText` → `execCommand` →
  the accessibility `beforeinput`+DataTransfer channel) for inserts — with
  `settled` from the site's settle policy. `keepChangeCaret` and the insert
  helpers become driver-internal, and the self-contained DOM write lanes
  migrate: `edit.ts` (`x`, `D`, `dd`, `cc`), `put.ts` (`o`/`O`, `p`/`P`,
  `putOverUnits`), `yank.ts`, plus the history channel declaration.
  Operator's DOM path is *not* here: it routes through `visual.ts`'s
  `applyOperatorSelection`, so it lands with visual.
- **M3d — DOM visual.** M3d-i landed the contract-shaped transforms
  (`visualTextObject`'s DOM half on the shared helper, swap-ends with
  direction, deselect via the block-scoped write). The remainder — the
  visual edit family and operator application — is **not pending work**:
  it is part of the discovered boundary below.

#### The native-channel boundary (discovered M3d-i, 2026-12-12)

M3d-i migrated the contract-shaped visual transforms — multi-block text
objects, swap-ends, deselect — and its deferral inventory, stacked on
M3b/M3c's, completed a picture the plan had anticipated only partially:
**the DOM substrate's unmigrated lanes are native channels by physics, not
work-in-progress.** The boundary, each entry carrying in-code evidence:

1. **Block-local motions** (normal and visual): BlockPoint space with
   block-walking; whole-doc offsets would price every motion at a
   whole-editor TreeWalker pass (the C2 regression).
2. **Browser visual char/line moves**: `selection.modify` is the
   visual-line channel; snapshot logical lines cannot reproduce wrapped
   rendering.
3. **Block-local word objects and element-level ranges** (code spans,
   paragraph objects, line-mode rendering): node-shaped selections with no
   offset representation.
4. **Page-native key recipes**: `openLine`, linewise put, `dd`'s
   whole-block path, the history cascade, all of Docs.
5. **The visual edit family and operator application**
   (`visual_delete`/`change`/`yank`/`put`, the `visual_line_*` edits,
   `applyOperatorSelection`, `keepChangeCaret`, `selectedText`,
   `rangeStartPoint`): they operate on live DOM selections; routing them
   through global offsets would round-trip a selection to land where it
   started.

Consequences for the remaining plan:

- **M3d-ii is removed from the plan (2026-12-12).** It had no consumer:
  behavior is identical through either route, and the only hypothetical
  beneficiary — dot-repeat built as plan-replay — is a feature that does
  not exist and would warrant a fresh design against the then-current
  engine, not the completion of a stale lane migration. If dot-repeat (or
  another feature) ever wants every edit to flow through `apply`, design it
  then, from scratch.
- **M4 is cleanly unblocked: it formalizes the boundary.** With no pending
  migration shadow, M4's job is precise — the settle signal lands at the
  convergence points (`deleteRichSelection`/`waitForEdit`, which every
  write channel funnels through, surface-backed and native alike); the
  `SitePolicy` edit hooks re-home to surface profiles at their call sites
  (the driver's cascade and the native lanes, unchanged in channel); and
  the router's `siteKeyOnly` fallback becomes Docs' key-recipe profile.
- The migration's core deliverable is complete: **every cascade-shaped
  channel on every substrate is surface-served** — all of flat, all of
  Ace's model, and the DOM's contract-shaped lanes — with the seam's
  conformance suites, fail-closed chains and economics verified at every
  landing.
- **M4 — formalize the boundary.** Two components: the mutation-based
  settle signal replacing the `settleMs` polling at the write convergence
  points (landed as M4a — `waitForEditorChange` in `dom.ts`), and the
  vocabulary reconciliation recorded in §4.5 — `SitePolicy` is the single
  profile mechanism; the hook re-homing the proposal sketched was
  satisfied by the as-built tree; the router's key-only fallback is Docs'
  key-recipe profile (Docs alone, since Ace's model driver took over its
  writes). The speculative parts stay unbuilt on purpose: a Docs
  key-surface driver, configurable channel ordering with one consumer,
  and a generic block lens over `units()` — each waits for a real
  consumer.

The proposal's guardrails all carry over: suites green with the lane
disabled; no command regresses from "works" to "needs an adapter"; insert,
IME, undo and clipboard tests unchanged; the DOM-force switch keeps
regressions attributable.

## 6. Answers to the proposal's open questions

| # | Question | Answer |
| --- | --- | --- |
| 1 | Contract in `src/vim/adapters` or a separate package? | In-repo: `src/vim/surface/` (contract, resolver, drivers, profiles, testing). A separate package is speculative until a second consumer exists — the proposal's own §8.1 logic, applied earlier. |
| 2 | Whole-text + offset enough, or `getLine(n)`/`lineCount`? | Lazy `text()` + memoised `lines(): LineSpan[]` covers both without a second read API. Line/column is driver-internal, never engine state. |
| 3 | Who owns multi-command transactions (`3p`, dot-repeat)? | The engine: `surface.transaction(label, fn)` groups engine-decided sequences; single operators group inside `apply` via `plan.label`. |
| 4 | Accept internal finders (CM6 back-reference, Monaco global)? | Yes, with the identity probe + e2e bundle + one-file removal — the proposal's stance, plus the probe it was missing. |
| 5 | Does `SitePolicy` keep a `model` hook? | The question dissolves: profiles *are* the site layer for edit application; `sites.ts` keeps match predicates and key recipes only (§4.5). |
| 6 | Smallest test-only switch for fallback parity? | A `surfaceLane` flag in the existing testhook config (`"auto" \| "dom"`), applied per-frame like `blockUnmapped`; no e2e doubling — run the forced lane on the affected sandboxes only. **Not built as of 2026-12-13; see IMPLEMENTATION_PLAN.md.** |

## 7. Decisions

Recorded 2026-12-12, closing the three open calls.

### D1. Notion is deprioritised — and cannot nullify this design

The question was whether a future Notion verdict could force a redesign that
invalidates the surface architecture. Checked against the roadmap's possible
Notion outcomes:

| Possible Notion outcome | Where it lands in the target |
| --- | --- |
| **Typeahead queue** — keys arriving while an async commit is outstanding | It needs a uniform "mid-commit" signal. Today that would be another timing heuristic (a `settleMs` cousin); with `apply()` returning `settled`, the queue gets a contractual trigger. The surface *pre-conditions* this work instead of conflicting with it. |
| **Caret guard** — caret relocation after motions in async windows | An engine-side guard keyed on settle completion, inside the parser loop. A pipeline concern, orthogonal to the seam. |
| **Virtualised blocks** — the DOM is a partial window on long pages | `windowed: true` on the DOM substrate plus profile restrictions (boundary-key motions, no whole-DOM search). Already a *today* problem — whole-document search over a virtualised page already reads an incomplete DOM — so the surface makes an existing lie explicit rather than introducing a new one. |
| **Worst case: an async-first engine loop** | Would rewrite the parser in `content.ts` *around* the seam. `settled`, versioned `apply` and `stale` retry already carry the async primitives, so the contract survives an async engine unchanged. |

The dependency is one-way: future Notion work *benefits* from the surface
(settle signals, windowed encoding, boundary-key channels all exist as
slots), and no part of M0–M5 waits on a Notion verdict. The one honest
monitor point: the mutation-based settle signal is unproven on Notion's
commit path specifically — if Notion turns out to commit some edits without
an observable DOM mutation, `settle.signal` gains another variant. That is a
contained extension, not a redesign. Conclusion: **deprioritising Notion is
safe for this architecture, and the architecture is safe for Notion's
return.**

### D2. Redesign appetite: high — the unit tier becomes the spec

Vimceratops is early; the backend may be redesigned more than once before it
settles. That changes the migration posture rather than the target:

- **FakeSurface first is the plan, not scaffolding.** The engine's
  snapshot/plan semantics are written and exhaustively tested against the
  fake in the unit tier before any driver work. Those tests become the
  *executable spec* of the vim core — the artefact that survives a redesign
  of everything around it.
- **Wrap the algorithms, re-base the consumers.** `dom.ts` and `text.ts`
  keep their proven algorithms as driver internals; the consumption layer
  (the ~62 `isContentEditable` branches, ~90 predicate uses) is re-plumbed
  once against the contract rather than preserved for compatibility.
- **Bigger, gated landings.** With the fake-backed spec carrying most of the
  correctness in the fast unit tier, the e2e matrix gates fewer, larger
  landings (reads, then writes, then `visual.ts` last) instead of a long
  module drip with a prolonged dual-path window.
- The stability anchors a future redesign rebuilds around stay fixed: the
  pure core (`text.ts`), the `CommandMeta` router contract, and the
  invariants in [ARCHITECTURE.md §5](ARCHITECTURE.md#5-design-invariants).
  Nothing in this layer asks them to change.
- The wrong-but-plausible risk of model-lane edits is accepted as part of
  this appetite. The mitigation set (identity probe, version, retry-once,
  DOM-force switch) is designed in; whether it is *enough* gets revisited
  after M2's real-world exposure, not before.

### D3. No upstreaming — solve the vim problem first

Upstreaming to editor-adapter is off the critical path, precisely because
the interface is not stable enough to share yet. Freezing the contract now
would serve the package, not the product; and the proposal's own governance
conditions (build, typings, tests, CI, npm release) would not pass today
anyway. Consequences:

- **M6 is removed.** The contract, drivers and profiles live in
  `src/vim/surface/` and are free to evolve with the engine. The proposal's
  §8 becomes future reading, not a commitment; revisit only if a second
  consumer materialises *and* the contract has survived a redesign.
- **Licence hygiene while writing in-repo:** write each finder against the
  editor's own public API and documentation, not against editor-adapter's
  source, so no NOTICE entry is needed. If code is ever copied from
  editor-adapter (MIT), it carries the MIT notice into
  [NOTICE.md](../NOTICE.md) — avoid by default.
- What survives from the upstream analysis is the boundary itself, not the
  package: drivers are text/selection/ranges, profiles are page truths, and
  Vim semantics are never shared. That separation is what makes a later
  extraction possible *if* it ever earns its costs.
