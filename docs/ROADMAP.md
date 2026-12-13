# Roadmap

Open work for Vimceratops, consolidated from the earlier planning documents.
Those documents were removed once their completed phases had landed; the
detailed history is available in git. See
[REARCHITECTURE_PLAN.md](REARCHITECTURE_PLAN.md) for the current engineering
plan (adapter v2), [IMPLEMENTATION_PLAN.md](IMPLEMENTATION_PLAN.md) for the
closed hardening pass, [ARCHITECTURE.md](ARCHITECTURE.md) for the as-built
runtime, and [DEVELOPMENT.md](../DEVELOPMENT.md) for the build and test
workflow.

## Done — editing surface

The surface migration (M0–M4) is complete: every cascade-shaped channel
on every substrate is surface-served, all of Ace runs on its model surface,
and the DOM's unmigrated lanes are a recorded native-channel boundary, not
pending work. M3d-ii is removed from the plan; revisit with a fresh design
only if dot-repeat (or another feature) ever wants every edit to flow
through `apply`. The design, decisions and boundary are in
[EDITING_SURFACE_TARGET.md](EDITING_SURFACE_TARGET.md).

## Done — continuous integration

GitHub Actions is green: the e2e lane’s 317 non-matrix tests plus 710
generated matrix cases, 594 unit tests and `web-ext lint` on every push. Both
preflights the first run was meant to watch were fine (the runner's Firefox is
161; Selenium Manager fetched the matching geckodriver). Getting there took a
systemic test fix: under the four-core runner, three suites across two runs
sent F8 before the content script had applied its test config, and the
frame-reload test matched the outgoing document. Every F8 now waits for the
guest's readiness signal, the reload test waits for a new document marker, and
the e2e lane runs its matrix and worker lanes sequentially. The workflow is in
`.github/workflows/ci.yml`; the known-flakes note is in
[DEVELOPMENT.md](../DEVELOPMENT.md).

## Done — implementation hardening

The surface migration is complete, but the command-facing seam is not. The
ordered workstreams, acceptance criteria and gates are in
[IMPLEMENTATION_PLAN.md](IMPLEMENTATION_PLAN.md). WS1–WS6 have landed:
commands resolve through the session, the key-only lane is centralized, the
platform modules are split, surfaces are stateless, the router has typed
outcomes plus an effect adapter, and the test/property backfill is in. The
only deferred item is WS1 Slice C (explicit session arguments), kept out of
the command registry to avoid churn.

- **EditorSession.** Resolve the editor, surface and policy once per command;
  stop re-resolving in every command body.
- **Key-only lane.** Centralize the Docs native-key path so `siteKeyOnly` leaves
  the command modules and the router.
- **Module boundaries.** Split `dom.ts` and `visual.ts` and narrow the site
  layer into `sites/policies.ts` + `sites/keys.ts`, so command modules stop
  depending on whole platform modules.
- **Contract lifecycle.** Decide per-element cache vs stateless surfaces, and
  remove or implement the members with no production consumer.
- **Router outcomes.** Type the command result and isolate clipboard/UI/test
  effects ahead of `:` and macros.
- **Tests.** Run command-level conformance over `FakeSurface` and add
  offset-mapping property tests.
- **Substrate choice.** Generic commands use `session.kind`; the recorded
  native lanes use `isDomEditor`; raw `isContentEditable` checks dropped from
  67 to 9, confined to the DOM implementation and boundary helper.

## Parked — Notion, may come back around

Deprioritised 2026-12-12. The surface design has checked the possible
outcomes of this work and reserved slots for all of them (settle signal,
`windowed` profiles, boundary-key channels, an async-capable contract), so
the dependency runs one way: picking this back up gets easier after the
surface lands — which it has. See decision D1 in
[EDITING_SURFACE_TARGET.md](EDITING_SURFACE_TARGET.md).

- **Notion measurement gate.** Run the long-page protocol against a hostile
  Notion page (virtualised blocks, tables, code blocks, side peek) with real
  key repeat. Only if it reproduces lost keys during async `dd`/`o`/`O`/put,
  or caret relocation after motions, build the typeahead queue and caret
  guard.
- **Notion `beforeinput` safety net.** A cheap guard against a leaked key
  typing into the document outside insert mode. It is independent of the
  measurement gate and worth doing either way; it stays parked with the rest
  of the Notion work for now.

## Editor coverage

- **Tier 2 sandboxes:** CKEditor 5, TinyMCE, Trix and Editor.js. Check the
  licences before vendoring any bundle, and split the heavy suite first so
  the normal matrix stays fast.
- **Tier 3 / on demand:** Monaco, Draft.js and framework wrappers (TipTap,
  Remirror, Milkdown, BlockNote, Novel, Plate) only when a real target site
  needs them.
- **Notion-shaped tests:** async fixtures and invariants scoped to failures
  observed in the measurement gate, plus the long-page checklist.

See [e2e/sandboxes/README.md](../e2e/sandboxes/README.md) for the sandbox
contract and how to add an editor.

## Feature parity

The feature list below now lands on the surface-clean engine. Dot-repeat in
particular deserves a fresh design against the current engine rather than a
revival of the removed M3d-ii lane (see
[EDITING_SURFACE_TARGET.md](EDITING_SURFACE_TARGET.md)).

- `:` ex command line and a guest command registry.
- Dot-repeat, macros (`q`/`@`), marks (`m` and `` ` ``) and `gv`.
- Selection/visual polish and count display in the badge.
- Search match visibility and a match count.
- Optional toolbar popup for the global switch and "disable on this site".
- Settings import/export.
- Per-site adapters for editors that need special handling, such as Gmail
  compose.

Operator counts (`2dd`, `d2w`, `3x`) are implemented. Named registers remain
out of scope.

## Portability

- A `platform.ts` layer for Chromium: `shadowRoot` vs `openOrClosedShadowRoot`,
  `browser` vs `chrome`, page-realm synthetic key dispatch and MV3
  service-worker differences.
- The extension is currently Firefox desktop only.

## Deferred or not planned

- **Default (canvas) Google Docs.** The accessibility editor is the supported
  path; do not invest in a canvas adapter unless a concrete feature requires
  guest-owned canvas keys.
- **Named registers.** Out of scope.
- **CodeMirror 5 / hidden-textarea adapter.** Deferred. CodeMirror 5 is
  archived upstream; the shape may return for another hidden-textarea editor,
  but it is not on the roadmap.
- **Docs claim/stand-down protocol.** Not on the roadmap; it adds persistent
  ownership state without making the canvas editor work.
