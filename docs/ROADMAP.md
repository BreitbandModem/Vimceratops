# Roadmap

Open work for Vimceratops. The as-built runtime is described in
[ARCHITECTURE.md](ARCHITECTURE.md), and build/test workflow in
[DEVELOPMENT.md](../DEVELOPMENT.md). Completed design records are in git
history.

## Recently completed

- **Adapter v2.** Every command family (motions, edit, put, visual, operator,
  find, search, indent, history) runs through one `EditorAdapter`. The old
  surface, session, native-lane and per-command substrate branches are gone.
- **Rich adapter split.** The contract facade is thin; projection, motions,
  writes, line operations and page recipes live in focused modules.
- **Docs.** The accessibility event target is contenteditable and runs through
  the rich adapter's key-only mode. The obsolete textarea mirror adapter was
  removed; key-only text inputs now fail closed.
- **Test gates.** Unit adapter conformance plus focused rich-module suites,
  the e2e suite tier, the 710-case editor matrix and the production smoke
  are green in CI.
- **CodeMirror 6 model adapter.** `CM6Adapter` reads `view.state` and writes
  one transaction through a page-realm bridge, with a conservative probe and
  rich fallback. The CM6 matrix shard is 61/61 with no new exclusions, and a
  focused CM6 e2e suite covers motions, edits, search, history and fallback.
  The real-site manual probe remains; see
  [CODEMIRROR6_PLAN.md](CODEMIRROR6_PLAN.md).
- **CodeMirror 5 model adapter.** `CM5Adapter` resolves the instance exposed
  on the `.CodeMirror` wrapper (the hidden textarea is only CM5's input
  mirror), reads/writes CM5's document and selection, and drives CM5's own
  undo/redo. A missing instance declines instead of flat-editing the hidden
  textarea. The `cm5` sandbox runs the shared matrix and a focused e2e suite
  covers CodePen's DOM shape.

## Engineering follow-ups

- **Command vocabulary.** The `visual_line_*` command names are retained for
  keymap compatibility even though the line implementation is folded into the
  visual selection model. Retiring them is a migration, not a behaviour
  change; do it when the keymap surface is next revised.
- **Settings schema.** A descriptor table for settings and an options-page e2e
  would make new settings cheaper to add and harder to break. Current settings
  sanitising is covered by unit tests only.
- **Page-recipe coverage.** The extracted rich modules have focused jsdom
  suites. Keep adding a case there whenever a site quirk moves out of e2e-only
  coverage.
- **CodeMirror 6 real-site probe.** The sandbox exposes `window.view`; confirm
  the discovery channel on one real CM6 site and record it. The adapter plan,
  contract mapping and bridge design are in
  [CODEMIRROR6_PLAN.md](CODEMIRROR6_PLAN.md).
- **CodeMirror 5 real-site probe.** The sandbox covers CM5's DOM shape; still
  confirm `wrapper.CodeMirror` discovery on CodePen itself.
- **Other windowed text inputs.** Any further hidden-textarea editor needs
  its own adapter built against a real target; the retired mirror is not a
  stopgap.

## Notion

The adapter keeps Notion's async settle signal, multi-root line state and
boundary-key motions. The remaining work is measurement, not architecture:

- Run the long-page protocol against a hostile Notion page (virtualised blocks,
  tables, code blocks, side peek) with real key repeat. Only if it reproduces
  lost keys during async `dd`/`o`/`O`/put, or caret relocation after motions,
  add a typeahead queue and caret guard.
- Keep the cheap `beforeinput` safety net as a candidate; it is independent of
  the measurement gate.

## Editor coverage

- **Tier 2 sandboxes:** CKEditor 5, TinyMCE, Trix and Editor.js. Check the
  licences before vendoring any bundle, and split the heavy suite first so the
  normal matrix stays fast.
- **Tier 3 / on demand:** Monaco, Draft.js and framework wrappers (TipTap,
  Remirror, Milkdown, BlockNote, Novel, Plate) only when a real target site
  needs them.
- **Notion-shaped tests:** async fixtures and invariants scoped to failures
  observed in the measurement gate, plus the long-page checklist.

See [e2e/sandboxes/README.md](../e2e/sandboxes/README.md) for the sandbox
contract and how to add an editor.

## Feature parity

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
- **Docs claim/stand-down protocol.** Not on the roadmap; it adds persistent
  ownership state without making the canvas editor work.
