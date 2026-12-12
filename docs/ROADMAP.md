# Roadmap

Open work for Vimceratops, consolidated from the earlier planning documents.
Those documents were removed once their completed phases had landed; the
detailed history is available in git. See [DEVELOPMENT.md](../DEVELOPMENT.md)
for the build and test workflow, and [TRIDACTYL_INTERFACE.md](TRIDACTYL_INTERFACE.md)
for the host interface.

## Next up

- **Notion measurement gate.** Run the long-page protocol against a hostile
  Notion page (virtualised blocks, tables, code blocks, side peek) with real
  key repeat. Only if it reproduces lost keys during async `dd`/`o`/`O`/put,
  or caret relocation after motions, build the typeahead queue and caret
  guard.
- **Notion `beforeinput` safety net.** A cheap guard against a leaked key
  typing into the document outside insert mode. It is independent of the
  measurement gate and worth doing either way.
- **CI.** A GitHub Actions workflow for `typecheck`, unit tests and the
  headless e2e suite.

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
