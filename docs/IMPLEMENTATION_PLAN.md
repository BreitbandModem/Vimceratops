# Implementation plan: command-facing surface and boundary cleanup

Status: closed 2026-12-13. This is the ordered engineering record for the
implementation-hardening pass. It did **not** reopen the editing-surface
migration: M0–M4 were already done, and the native-channel boundary in
[EDITING_SURFACE_TARGET.md §5.1](EDITING_SURFACE_TARGET.md#the-native-channel-boundary-discovered-m3d-i-2026-12-12)
stays. It made the surface the environment commands run in, instead of a lane
they may call.

The as-built runtime is in [ARCHITECTURE.md](ARCHITECTURE.md); feature work is
in [ROADMAP.md](ROADMAP.md).

## 1. Why

The surface contract is sound and every cascade-shaped write channel is
surface-served, but command modules still choose a substrate before they reach
it:

- `surfaceFor` is now confined to `editor_session.ts`; every command resolves
  through `sessionFor` (51 direct calls before WS1);
- ~67 `isContentEditable` occurrences in `src/vim/`;
- 32 `applyToElem` call sites in command modules (2 after WS2b);
- ~29 key-only command branches before WS2b, now eight selection-shape checks
  in `visual.ts`/`soft_line.ts`; `siteKeyOnly` itself is confined to
  `sites/policies.ts` and the flat driver;
- 12 engine-side modules import `dom.ts` directly (`sites/policies.ts` plus 11 command
  modules);
- flat and DOM surfaces are constructed per call, so their ledger/transaction
  state is not production state; Ace is the only cached driver;
- the surface `nativeKey`, `expect` and `transaction` have no production
  consumer;
- `router.runCommand` mixes dispatch, registers, counts, clipboard, UI and test
  hooks.

The result is duplicated logic (`x`/`D` in `edit.ts`, line-at-caret in
`yank.ts`, motions in `motion.ts`), behavior drift between arms, and a large
blast radius for every new command. The goal is not fewer lines; it is one
place where substrate and page truth are decided.

## 2. Goals and non-goals

### Goals

1. Resolve the editor, surface and site policy **once per dispatched command**.
2. Make the key-only Docs path a single lane, not a condition copied into every
   command.
3. Narrow `dom.ts`, `visual.ts` and `sites/policies.ts` so command modules depend on a
   small interface rather than the whole platform.
4. Make the contract honest: every member either has a production consumer or
   is explicitly test-only/future.
5. Type the command result and isolate router side effects ahead of `:` and
   macros.
6. Keep the unit suite fast and the e2e matrix/smoke tiers behavior-identical.

### Non-goals

- No M3d-ii revival. Visual edits, operator application and block-local motions
  stay native unless a concrete feature (dot-repeat, substrate-neutral
  visual-line) justifies a contract amendment.
- No speculative Docs surface driver, CM6/Monaco driver or Chromium platform
  layer in this plan.
- No new user-facing features. Feature parity is tracked separately in
  [ROADMAP.md](ROADMAP.md).
- No named registers, macros or marks.
- No change to targeting, activation/release, insert mode, UI or the Tridactyl
  interface.

## 3. Baseline and targets

Baseline measured 2026-12-13 (`src/` = 14,866 lines, unit = 32 files / 572
tests). Targets are review gates, not vanity metrics; the e2e matrix is the
behavior gate. The current column records the latest landed state (WS3a:
`src/` = 15,246 lines, unit = 38 files / 594 tests).

| Metric | Baseline | Current | Target | Why |
| --- | ---: | ---: | ---: | --- |
| `surfaceFor(` call sites in `src/vim` | 51 | 0 direct + session | ≤ 10 | Resolution belongs to the session/boundary |
| `isContentEditable` occurrences in `src/vim` | 67 | 67 | ≤ 20 | Drivers own substrate checks |
| `applyToElem` calls in command modules | 32 | 2 | ≤ 5 | Flat driver owns the input path |
| `siteKeyOnly` checks outside `sites/policies.ts` | 40 | 1 (flat driver) | ≤ 5 | One key-only lane |
| Engine modules importing a platform barrel | 12 | 0 | narrow modules only | Narrow dependency |
| `router.ts` `any` uses in command args/results | several | 0 | 0 | Typed outcomes |
| Per-call flat/DOM surface lifecycle | yes | yes | decided | Cache or stateless, documented |
| `npm test` | 572 pass | 594 pass | 594+ pass | No regression |
| e2e matrix | 0 bug, 0 gap | 0 bug, 0 gap | unchanged | Behavior gate |

## 4. Workstreams

Each workstream is independently landable and gated. Land them as small,
reviewable PRs; do not open a dual path that outlives a milestone.

### WS1 — `EditorSession` (highest value)

**Problem.** Every command re-resolves the editor, surface, site policy and
snapshot. `surfaceFor` is cheap but not free, and the repeated resolution is
where substrate branches multiply.

**Design.** Add `src/vim/editor_session.ts`:

```ts
export interface EditorSession {
    readonly element: HTMLElement
    readonly surface: EditingSurface | null
    readonly policy: SitePolicy | null
    readonly keyOnly: boolean
    snapshot(): Snapshot | null
    apply(plan: EditPlan): ApplyResult
    setSelection(anchor: Offset, head?: Offset): boolean
    setCaretInBlock(block: BlockRef, offset: Offset): boolean
    nativeKey(spec: SemanticKey): boolean
    focus(): void
    reveal(offset: Offset): void
}
```

Resolution order: `surfaceFor(element)` → `sitePolicy(element)` →
`keyOnly = siteKeyOnly(element)`; `snapshot()` is captured lazily so a command
that never reads pays nothing. Keep `target.ts` out of the engine: the router
resolves the element and constructs the session.

**Lifetime.** Prefer a per-dispatch session owned by `router.runCommand`. Do
not use a module-level "current session": `put`, history and host actions are
async and could interleave. If a command calls a helper with only the element,
use a `WeakMap<HTMLElement, EditorSession>` populated for the dispatch and
cleared in `finally`; this is a cache, not authority.

**Migration in three slices:**

1. **Slice A (no signature churn).** Create the session and a
   `sessionFor(element)` accessor. Replace `surfaceFor(e)` with
   `sessionFor(e).surface` in `yank.ts`, `edit.ts`, `motion.ts` (the three
   highest-dup modules). Behavior must be byte-identical; run the focused e2e
   suites.
2. **Slice B.** Migrate `put.ts`, `find.ts`, `search.ts`, `operator.ts` and the
   surface-shaped half of `visual.ts`. Pass the session into the command
   wrapper where convenient; keep boundary functions element-based.
3. **Slice C.** Change `vimCommands` entries that are now session-based to
   accept the session; keep a thin `(element, ...args)` adapter in
   `routeCommand` for the boundary commands.

**First PR (suggested).** Add `src/vim/editor_session.ts` and
`tests/editor_session.test.ts`; wire `router.runCommand` to construct the
session; replace `surfaceFor(e)` with `sessionFor(e).surface` in `yank.ts`,
`edit.ts` and `motion.ts` only. Do not change command signatures yet. The PR
body reports the `surfaceFor` count before/after and the affected e2e
suites. This keeps the first landing mechanical and easy to revert.

**Slice A is landed (2026-12-13).** `src/vim/editor_session.ts` and
`tests/editor_session.test.ts` exist; `router.runCommand` brackets a dispatch
with `beginEditorSession` / `endEditorSession`; `yank`, `edit` and `motion`
use `sessionFor`. **Slice B is also landed:** `find`, `search`, `operator`,
`put`, `history` and the surface-shaped paths in `visual.ts` use the session;
`surfaceFor` now appears only inside `editor_session.ts`. Unit suite:
38 files / 594 tests. Focused e2e: `editor_surfaces`, the yank suites,
`vim_motions`, the change suites, `editor_find_*`, `editor_search`, the
operator suites, the put suites, the visual suites and `editor_native_undo`,
all green.

**Slice C is deferred.** Passing the session as an explicit command argument
would remove the remaining `sessionFor(element)` lookups, but the lookup
already gives one resolution per dispatch. Do it together with WS5's typed
outcomes rather than as a separate API churn.

**Acceptance**

- `surfaceFor` call sites ≤ 10 (session, resolver, boundary helpers, tests).
- No command constructs a surface inside its own branch logic.
- `npm run typecheck`, `npm test`, the affected e2e suites and the matrix pass.
- A debug log at session creation records driver id and decline reason (only
  when `settings.debug` is on).

### WS2 — the key-only lane

**Problem.** Docs is the only key-only profile, yet `siteKeyOnly` is checked in
~40 places. Each command repeats the same rich/flat/key-only triangle.

**Design.** Add `src/vim/surface/native.ts` (or `key_lane.ts`) with the narrow
operations the key-only path actually needs:

- `nativeKey(element, semantic)` — site recipe first, generic semantic table
  second, `dispatchSiteKey` last;
- `mirrorMotion(element, target)` — the remaining `moveMirrorTo` behavior;
- `openLine`, `insertText`, `replaceText`, `history` accessors that already
  live in `sites/policies.ts`.

`EditorSession.nativeKey` delegates to this lane. `router.runCommand`'s
`CommandMeta.native` fallback calls `session.nativeKey(...)`; no other module
consults `siteKeyOnly`.

**Order.** After WS1 slices A/B. It is easier to delete branches once the
session is the resolution point.

**Acceptance**

- `siteKeyOnly` appears only in `sites/policies.ts` and the flat driver.
- Docs e2e suites, the Ace suites and the smoke password/Notion checks pass.
- `CommandMeta.native` is interpreted in exactly one place.
- A key-only target still declines whole-document reads by construction; no
  windowed surface pretends to answer them.

**WS2a is landed (2026-12-13).** The session owns `keyOnly` and `nativeKey`;
the router fallback calls `session.nativeKey`; `siteKeyOnly` now appears only
in `sites/policies.ts` and the flat driver's refusal. Command modules use
`sessionFor(element).keyOnly` instead of importing the site predicate. Unit
suite: 38 files / 594 tests. Focused e2e: `editor_sites`, `editor_surfaces`
and `editor_native_undo`, green.

**WS2b is landed (2026-12-13).** `src/vim/native_lane.ts` owns
`keyOnlyInput`, the key-only predicate check and the `applyToElem` retyping;
commands return its explicit handled/unhandled result. The 29 repeated
`session.keyOnly && !surface` branch bodies are gone; the remaining eight
checks are selection-shape decisions in `visual.ts`/`soft_line.ts`, and the
two `applyToElem` calls left in command modules are the operator's flat
selection restore. `siteKeyOnly` remains only in `sites/policies.ts` and the flat
driver. Focused e2e: 17 suites / 113 tests across sites, surfaces, yank,
motion, find, search, operator, change, put, visual and native undo, green.

### WS3 — narrow the platform modules

**Problem.** `dom.ts` had 62 exports and 12 engine-side modules imported it (11
command modules plus `sites/policies.ts`); `visual.ts` mixes transforms, objects,
rendering and edits in 1,540 lines; `sites/policies.ts` was a utility module as much as
a policy registry.

**Design.**

- Split `dom.ts` into `src/vim/dom/`:
  - `model.ts` — the block model, caret mapping, block-local motions;
  - `keys.ts` — synthetic dispatch, settle, rich delete.
  - Keep a small `dom.ts` barrel for tests and back-compat; source modules
    import the narrow file.
- Split `visual.ts` into `src/vim/visual/`:
  - `selection.ts` — pure snapshot transforms (landed);
  - `objects.ts` — code spans, paragraphs, words, quote/paren objects;
  - `line.ts` — visual-line snapshot/restore/render;
  - `edits.ts` — `visual_delete/change/yank/put` and
    `applyOperatorSelection`.
- Split `sites/policies.ts`:
  - `sites/policies.ts` — the three policies and registry;
  - `sites/keys.ts` — `SemanticKey`, `semanticKeyForMotion`, the generic table;
  - keep the unit walk and edit hooks with the policies;
  - `commands.ts` imports `SemanticKey` from `sites/keys`, not `sites`.
- Dependency rule: command modules may import `session`, `text.ts`, the
  native lane and explicitly allowlisted boundary helpers. They must not
  import the synthetic-key dispatcher or a whole platform barrel.

**Acceptance**

- No static import cycles (keep the current zero-cycle property).
- Command-module imports match the allowlist in the plan review.
- `visual.ts`, `dom.ts` and the `sites/` layer are thin barrels/narrow modules.
- Unit and e2e suites unchanged; `npm run build` and `web-ext lint` pass.

**WS3 is landed (2026-12-13).** `dom.ts` is a 14-line barrel over
`dom/model.ts` (block model/caret) and `dom/keys.ts` (synthetic dispatch,
settle, rich delete); `sites/index.ts` is a barrel over `sites/policies.ts` and
`sites/keys.ts`; `visual.ts` is a 171-line motion orchestrator and barrel over
`visual/selection.ts`, `visual/objects.ts`, `visual/line.ts`,
`visual/edits.ts` and `visual/mirror.ts`. Every source module imports the
narrow file, not a barrel. `tests/architecture.test.ts` guards the
boundaries: `surfaceFor` is confined to the resolver/session, `siteKeyOnly`
to the policy registry/flat driver, and no source module imports the `dom` or
`sites` barrel. Focused e2e: 19 suites / 116 tests across sites, surfaces,
native undo, find, search, operator, change, put, visual, visual-line, yank
and motions, green.

The remaining structural opportunity is `dom/model.ts` (1,049 lines): its
block-local motion targets could split out if a later block lens earns a
consumer. That is not blocking WS4.

### WS4 — contract lifecycle and honesty

**Problem.** Flat and DOM surfaces are per call, yet `FlatSurface` carries a
ledger and `transaction`; `DomSurface.transaction` is a pass-through; `expect`
is never passed by the engine; `FlatSurface.nativeKey` returns `true` without
dispatching; DOM declares `history: "none"` while `undo()` calls `execCommand`.

**Decision (2026-12-13): Option A — stateless command surfaces.** Flat and
DOM surfaces stay per-dispatch. The flat ledger and its transaction state are
removed; `transaction` is a documented pass-through on flat/DOM (FakeSurface
models real grouping for the future), `expect` is an explicit future stale
guard, and the unused surface `nativeKey` is removed. DOM keeps
`history: "none"` with the documented meaning "the page owns undo"; its
`undo()` delegates to `execCommand`.

**Also in this workstream**

- The probes moved to `src/vim/surface/testing/driver_probes.ts`; the driver
  modules no longer export test instrumentation.
- `tests/surface_capabilities.test.ts` pins the flat/DOM history behaviour and
  the Ace model profile; `surface_ace.test.ts` asserts the model capability
  block.
- The `surfaceLane` switch remains unbuilt; it is not worth a second path
  unless regressions need per-lane attribution.

**As-built**

- Flat: no ledger, `undo()`/`redo()` are terminal `execCommand`; the flat
  write conformance runs with `{ history: false }`, and a focused test covers
  undo/redo against the browser command.
- Flat/DOM probes live outside the driver modules.
- Contract: `nativeKey` gone; `transaction` and `expect` carry explicit
  future/pass-through comments.
- Capability tests: 38 suites / 594 tests; focused e2e (native undo, surfaces,
  yank, change) green.

**Acceptance**

- Every public contract member has a production caller or an explicit
  `test-only`/`future` comment.
- Capability flags agree with behavioral tests.
- The lifecycle decision is recorded in the architecture doc.

### WS5 — router outcomes and effects

**Problem.** `router.runCommand` currently resolves, dispatches, repeats counts,
fills the register, copies the clipboard, renders UI, records test clips and
runs host/prompt actions. `any[]` args and `any` results hide the contract.

**Design.**

- Define `CommandOutcome` (the `boolean | Register | EditorOutcome` union) and
  type `vimCommands` as `(session, ...args: unknown[]) => ...` per command.
- Extract `applyCommandMeta(outcome, meta)` (mode/register/clipboard/count
  repetition) into `router.ts` helpers; keep it pure except for the register.
- Move UI rendering, clipboard writes and `recordTestClip` behind an
  `effects` interface owned by `content.ts`, or keep them in one small adapter
  so `runCommand` returns before they run.
- Keep `dispatchExstr` parsing, but return a parsed `{ name, args }` and make
  unknown commands explicit.
- This is also the prerequisite for `:`/macros/dot-repeat; do not build those
  features in this plan.

**WS5 is landed (2026-12-13).** `CommandResult` types every settled outcome;
`CommandFn` and `editorArgs` are `unknown[]` rather than `any`; count
repetition moved to `repeatCommand`; metadata application moved to
`applyCommandMeta`; and clipboard/UI/test-hook writes go through the
`RouterEffects` adapter (`setRouterEffects`, defaulting to the browser
implementations). `dispatchExstr` parses through `parseExstr`. A router test
pins the effect adapter. Focused e2e: 8 suites / 42 tests covering operators,
change, native undo, sites, keyboard visual, mode recovery and both
commandline paths.

**Acceptance**

- `router.ts` has no `any` in command args/results.
- `runCommand` is < 150 lines; the outcome table is unit-tested.
- Existing router/commands/history tests pass; e2e lifecycle unchanged.

### WS6 — test backfill

**Problem.** The surface contract has excellent conformance tests, but command
modules are still tested through their dual paths. The refactors above need
command-level coverage that does not depend on jsdom editing commands.

**Design.**

- Add a `FakeEditorSession` built on `FakeSurface` so `edit`, `motion`, `put`,
  `yank` and the surface-shaped `search`/`find` lanes can run against the
  executable spec.
- Add property-style tests for offset mapping: random block trees,
  `globalOffset`/`globalPointToDom` round-trips, `textspans` line edges,
  surrogate pairs and zero-width sentinels.
- Add a native-lane test for Docs key recipes and the mirror motion, so WS2's
  behavior is specified without a browser.
- Keep the capability manifest + `matrix_coverage.test.ts` as the single
  vocabulary. Do not add a parallel taxonomy.
- The e2e matrix remains the gate for real selection/synthetic-key behavior;
  the smoke tier remains the packaging gate.

**WS6 is landed (2026-12-13).**
`tests/command_plans.test.ts` drives `dd`, `cc`, `o`/`O`, `p`/`P`, motions and
find over `FakeSurface` snapshots; `tests/textspans_properties.test.ts` checks
block/line invariants over generated strings including newlines, surrogate
pairs and zero-width sentinels; `tests/native_lane.test.ts` covers the Docs
mirror plumbing. Full command invocation over a fake session waits for WS1
Slice C (explicit session arguments), which is deferred to keep the command
registry stable.

**Full matrix (2026-12-13, `E2E_OVERLAP=0 npm run test:e2e`).** The five
matrix shards passed all 710 generated cases (with expected skips), and the
remaining suites passed 317/317 tests across 58 files. This is the CI e2e
lane, run locally with the same sequential overlap setting.

**Acceptance**

- The refactored command modules have direct unit coverage over `FakeSurface`.
- The unit suite stays under ~5 s in `--runInBand` on CI.
- The matrix still reports `0 bug, 0 gap`; known failures remain expected
  failures that fail when they start passing.

## 5. Milestones

| Milestone | Content | Gate |
| --- | --- | --- |
| H0 — documentation | This plan, architecture refresh, status/links | `docs/` has no stale status or broken links |
| H1 — session skeleton + three modules | WS1 slices A/B for `yank`, `edit`, `motion` | Unit, focused e2e, metrics move |
| H2 — key-only lane | WS2; router fallback via session | Docs/Ace e2e, `siteKeyOnly` metric |
| H3 — module boundaries | WS3 splits; allowlist | Typecheck, unit, full e2e matrix |
| H4 — contract hygiene | WS4 decision + probes + capability tests | Contract tests, docs updated |
| H5 — router and coverage | WS5, WS6 | Full CI, metrics table, plan closed |

H1 gates H2 (the session is where `nativeKey` lives). H2 gates H3 (fewer
branches make the split mechanical). H4 and H5 are independent after H1.

## 6. Risks and mitigation

| Risk | Mitigation |
| --- | --- |
| Async `put`/history interleaving with a session cache | Per-dispatch `WeakMap`, clear in `finally`; no global "current" variable |
| Behavior drift in flat arms | Focused e2e per slice; keep `FakeSurface` conformance; do not rewrite range math |
| Import churn from the `dom/` split | One-release re-export shim; mechanical move + typecheck; delete shim before H3 closes |
| Cache invalidation if Option B is chosen | `WeakMap` + `isConnected` + disconnect/re-render invalidation; add a driver test |
| e2e flakes on the four-core runner | Sequential lane, guest-readiness wait, isolation re-run protocol (DEVELOPMENT.md) |
| Scope creep into visual/operator | Treat the boundary list as a hard fence; require a concrete consumer for any contract amendment |
| The plan becomes a second migration | Each workstream must reduce a metric and land independently; stop if it does not |

## 7. Definition of done

- The metrics table is at or below target, measured from the tree, not from the
  plan.
- `surfaceFor`/`siteKeyOnly`/`applyToElem` branches are concentrated in the
  session, drivers and native lane; command bodies read snapshots and produce
  plans.
- `dom.ts`, `visual.ts` and `sites/policies.ts` are split or thin; command modules have a
  narrow dependency allowlist.
- The contract has no unmarked dead members; the lifecycle decision is recorded.
- `router.ts` is typed and effect-isolated.
- `npm run typecheck`, `npm test`, `npm run e2e`, `npm run test:e2e` and
  `web-ext lint` are green; the matrix is still `0 bug, 0 gap`.

**Plan closed 2026-12-13.** All gates above are green on the current tree. The
one deferred item is WS1 Slice C (explicit session arguments); the
`sessionFor(element)` accessor already gives one resolution per dispatch, so
passing the session through every command signature is API churn without a
behavioural gain. Revisit it only if a future feature needs a command to hold
a session across an await.
- This plan is updated or closed, and `ARCHITECTURE.md`/`ROADMAP.md` point at
  the next state rather than the old one.

## 8. Tracking

Use this table in PR descriptions, not as a substitute for the gates.

| Workstream | Status | Evidence |
| --- | --- | --- |
| WS1 EditorSession | Slices A/B landed; Slice C deferred to WS5 | `src/vim/editor_session.ts`, `tests/editor_session.test.ts`; `surfaceFor` 51 direct → 0; focused e2e green |
| WS2 key-only lane | landed | `EditorSession.nativeKey`; `src/vim/native_lane.ts`; router fallback via session; `siteKeyOnly` only in `sites/policies.ts` + flat driver; `applyToElem` 32 → 2 in commands; focused e2e green |
| WS3 module boundaries | landed | `dom/`, `sites/`, `visual/` split; 171-line visual barrel; zero source barrel imports; `tests/architecture.test.ts`; focused e2e green |
| WS4 contract hygiene | landed | stateless surfaces; flat ledger removed; probes moved to testing; capability tests; `nativeKey` removed, `transaction`/`expect` documented |
| WS5 router outcomes | landed | typed `CommandResult`; `RouterEffects` adapter; `repeatCommand`/`applyCommandMeta`/`parseExstr`; zero `any`; focused e2e green |
| WS6 test backfill | landed | `tests/command_plans.test.ts`, `tests/textspans_properties.test.ts`, `tests/native_lane.test.ts`; full e2e green |

## 9. Outcome

Measured on the closed tree (2026-12-13):

| Metric | Before | After |
| --- | ---: | ---: |
| Direct `surfaceFor(` call sites | 51 | 0 outside `editor_session.ts` |
| `siteKeyOnly` checks outside the site layer/flat driver | 40 | 0 |
| `applyToElem` calls in command modules | 32 | 2 (operator flat restore) |
| `isContentEditable` occurrences | 67 | 9, confined to DOM drivers/model/keys, the session kind check and `native_selection.ts` |
| Generic command modules inspecting `isContentEditable` | 19 | 0 (they use `session.kind`) |
| Key-only mirror branch bodies | 29 | 8 selection-shape checks |
| `router.ts` `any` in command args/results | several | 0 |
| Platform modules | `dom.ts`, `sites.ts`, `visual.ts` monoliths | `dom/{model,keys}`, `sites/{index,policies,keys}`, `visual/{selection,objects,line,edits,mirror}` |
| Flat driver | 486 lines with a dead ledger | 329 lines, browser-owned history |
| Surface probes | in production driver files | `surface/testing/driver_probes.ts` |
| Unit tests | 32 files / 572 tests | 38 files / 594 tests |
| E2E | 317 non-matrix + 710 matrix cases | same, full run green |
| Production smoke | 16 checks | 16/16 green |

What did **not** change: the recorded native boundary still has per-command
branches (visual edits, operator application, block-local motions), and
generic commands still choose rich/flat operations by `session.kind`. The
surface is now the resolution point for every command, but the command bodies
are not yet substrate-blind. WS1 Slice C (explicit session arguments) is the
recorded follow-up; feature work is out of scope for this pass.
