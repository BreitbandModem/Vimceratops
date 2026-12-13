# CodeMirror 6 adapter — implementation plan

Status: **proposed**. This is the first dedicated model-adapter experiment
after `AceAdapter`. It is deliberately scoped to CM6 and to the existing
`EditorAdapter` contract; it does not introduce a new command or document
model.

## 1. Goal

Add a `CM6Adapter` that reads and writes CodeMirror 6's immutable
`EditorState` directly, instead of driving its virtualised contenteditable
through `RichAdapter`.

The adapter must:

- implement the existing `src/editor/contract.ts` verbs;
- reuse the shared `LineEditor` and `text.ts` semantics;
- be discovered through a conservative page-realm probe;
- fall back to the current rich adapter when the probe cannot prove the
  editor;
- pass the adapter conformance suite and the existing CM6 e2e matrix;
- keep the command layer substrate-free.

Non-goals for the first version:

- multiple cursors/ranges beyond the main selection;
- full language-aware indentation;
- soft-line promotion;
- changing CM6 extensions or reconfiguring the page's editor;
- a generic “all CodeMirror-based sites” claim without a real probe.

## 2. Why CM6 first

CM6 is the best model-adapter experiment because the document, selection
and edit channel are explicit and synchronous:

- the document is `view.state.doc`, a `Text` rope;
- positions are UTF-16 offsets, matching the engine;
- edits are transactions via `view.dispatch(...)`;
- selection is `view.state.selection.main`;
- `EditorView.findFromDOM` is a public lookup, and the DOM also carries the
  view through CM6's tile expando as a fallback.

The existing `cm6` sandbox is already in the e2e matrix, so behaviour can be
compared without inventing a new editor harness.

## 3. Current architecture touchpoints

| Area | File | Change |
| --- | --- | --- |
| Contract | `src/editor/contract.ts` | None expected |
| Resolution | `src/editor/resolve.ts` | Probe CM6 before the rich fallback |
| Adapter | `src/editor/cm6.ts` | New |
| Page bridge | `src/editor/cm6_bridge.ts` | New |
| Shared semantics | `src/editor/line_editor.ts`, `textdoc.ts` | Reuse unchanged |
| Tests | `tests/adapter_cm6.test.ts`, `tests/cm6_fixture.ts` | New |
| E2E | existing `cm6` sandbox + focused suite | Exercise the model path |
| Metrics | `scripts/architecture-metrics.mjs` | No command checks; adapter is allowed |

## 4. Discovery and the page-realm bridge

Content scripts run in an isolated world. A page's `view` object and CM6's
`cmTile` expandos are not reliably visible through Xray vision, so discovery
and every read/write must run in the page realm, as `AceSurface` already does.

### 4.1 Probe order

Given the resolved element (the `.cm-content` contenteditable or something
inside it):

1. Find the CM6 root: `element.closest(".cm-editor")`.
2. Resolve a view, in order:
   - an explicitly exposed page handle, e.g. `window.view`, when
     `view.dom` contains the element;
   - `window.EditorView.findFromDOM(root)` when the page exposes the class;
   - the CM6 tile back-reference:
     `root.querySelector(".cm-content")?.cmTile?.root?.view`.
3. Prove the candidate:
   - has `state.doc`, `state.selection`, `dispatch`, `contentDOM`, `dom`;
   - `view.dom.contains(element)` or `view.contentDOM.contains(element)`;
   - the document and selection are readable as primitives.
4. If any step fails, return `null` and let the resolver continue to
   `RichAdapter`.

The tile path is an implementation detail of CM6. It stays behind the probe
and is never used by the adapter directly. A CM6 upgrade that removes
`cmTile` simply falls back to the rich path.

### 4.2 Bridge operations

Compile one bridge per window realm with `wrappedJSObject.eval`, mirroring
`ace_surface.ts`. Only primitives cross the boundary.

| Operation | Input | Output | Notes |
| --- | --- | --- | --- |
| `probe` | root, element | boolean | Find and validate the view |
| `state` | root, element | `{ text, anchor, head, version, readOnly }` | `version` identifies the `doc` object |
| `setSelection` | root, element, anchor, head | boolean | `view.dispatch({ selection })` |
| `replace` | root, element, from, to, text, anchor, head | boolean | One transaction with changes and final selection |
| `undo` / `redo` | root, element | boolean | Try the model chord, then fall back to a synthetic key |
| `focus` | root, element | boolean | `view.focus()` |
| `reveal` | root, element, offset | boolean | Re-dispatch the selection with `scrollIntoView` |

`state` returns the full document text in the first version. The bridge keeps
a page-realm `WeakMap<doc, number>` and returns a stable `version`; the adapter
caches text by that version, so selection-only commands do not re-read the
document. The cache must be invalidated on any transaction/update.

### 4.3 History

CM6 owns history, but the `undo`/`redo` commands are not properties of
`EditorView`; they come from `@codemirror/commands`. The first implementation
will dispatch the standard history chords to `view.contentDOM` in the page
realm (`Ctrl/Cmd+Z`, `Ctrl/Cmd+Shift+Z`, `Ctrl+Y`), verify that the document
or selection changed, and return the result. If the chord cannot be proven,
declare `history: "keys"` and leave the conformance undo case skipped until a
reliable channel is found.

## 5. Adapter mapping

`CM6Adapter` follows `AceAdapter`: read into a `LineEditor`, mutate it, then
send one `TextEdit` through the bridge. This keeps Vim semantics shared.

| Contract verb | CM6 implementation |
| --- | --- |
| `selectionText` | `sliceDoc(from, to)`; line selections include `\n` per line |
| `selectionShape` | remembered line selection, otherwise `none`/`char` |
| `caretLineText` | cached text line at `state.selection.main.head` |
| `move` | shared `LineEditor.move`, then `setSelection` |
| `selectObject` | shared `LineEditor.selectObject`; `code_span` degrades to backticks |
| `selectLines` | line range from the first line start to the line after the last |
| `convertSelection` | shared line/char conversion |
| `swapSelectionEnds`, `collapseSelection` | shared model, then `setSelection` |
| `saveSelection` / `restoreSelection` | opaque `{ ranges, lineSelection }` snapshot |
| `deleteSelection` | one `replace` transaction; linewise deletes whole lines |
| `replaceSelection` | shared visual-put semantics, one transaction |
| `replaceChar` | one character-range transaction |
| `deleteChars`, `deleteToLineEnd` | one char-range transaction |
| `deleteLine` | line range, including the trailing break; last line absorbs the preceding break |
| `clearLine` | line content range to empty, keep the line |
| `openLine` | insert `\n` at the line start/end, place the caret on the new line |
| `put` | charwise at caret; linewise insert lines above/below |
| `indent` | initially `unsupported`; add model indent commands later |
| `undo` / `redo` | bridge history channel |
| `search`, `searchWord` | shared `LineEditor.search` over cached text |
| `focus` | `view.focus()` |
| `reveal` | bridge reveal with `scrollIntoView` |
| `promoteSoftLine` | not implemented |

### 5.1 Capabilities

```ts
{
    multiline: true,
    linewise: true,
    search: true,
    indent: false,
    softLine: false,
    history: "editor", // or "keys" if the chord path is the only reliable one
}
```

### 5.2 Line selections

CM6 has no native “linewise” selection mode. The adapter keeps the same
per-element line-selection state as `AceAdapter`:

- anchor/head are line indices;
- direction is `head < anchor`, with a `reversed` flag for a single line;
- rendering maps to a CM6 range from the first line start to the line after
  the last, or to the document end;
- `selectionText` includes one newline per selected line.

### 5.3 Read-only and multi-range

- If `view.state.readOnly`, edits decline with `reason: "unsupported"`.
- Multi-range selections are out of scope. Use `selection.main`; if more than
  one range exists, either follow the main range or decline, but do so
  explicitly and document it.
- CM6 normalises line endings to `\n`; positions are UTF-16 code units, so no
  offset translation is needed.

## 6. Resolution

In `src/editor/resolve.ts`, for a DOM editor:

1. If the element is inside `.cm-editor`, try `CM6Adapter.for(element)`.
2. If that returns `null`, continue to the existing `RichAdapter` probe.
3. If the rich probe also fails, decline as today.

A CM6 target must never fall through to `FlatAdapter`, and a broken probe
must never edit CM6's virtualised DOM as if it were ordinary rich text.

## 7. Tests

### 7.1 Unit

- `tests/cm6_fixture.ts`: a page-realm CM6 double with
  `state.doc.toString()`, `selection.main`, `dispatch(spec)`, `contentDOM`,
  `focus`, and a small undo stack.
- `tests/adapter_cm6.test.ts`: run `tests/adapter_conformance.ts` with
  `history: "editor"` and `undo` enabled if the fake supports it.
- Probe tests:
  - exposed `window.view` resolves;
  - tile/`cmTile` fallback resolves;
  - missing view returns `null` and the rich adapter remains available;
  - a read-only view declines edits.
- Text cache test: selection-only commands do not re-read the document after
  the first read; a transaction invalidates the cache.

### 7.2 E2E

- Existing `/codemirror` sandbox: the full matrix must stay green while the
  adapter id is `cm6` instead of `rich`.
- A focused `editor_cm6.local.test.ts` should assert against `window.view`:
  - motion, dd, cc, p/P and visual-line edit the CM6 document;
  - search selects the model range;
  - undo/redo restores the document and caret;
  - a page without a reachable view still follows the rich/decline path.
- Run the full matrix and smoke; CM6 must not add exclusions.

### 7.3 Manual

Check one real site with a reachable CM6 view and one without. Record the
probe result and the fallback behaviour in the PR description.

## 8. Phases and gates

### Phase 0 — discovery spike (no production code)

- Add a temporary page-realm probe to the CM6 sandbox and one real target.
- Confirm `window.view` and/or `cmTile.root.view` across the current CM6
  version.
- Confirm the history chord and whether `view.dispatch` is enough for all edits.
- Record findings in this document.

Gate: a throwaway probe report; no user-visible change.

### Phase 1 — bridge and read/motion path

- Add `cm6_bridge.ts` and the read/motion/selection half of `cm6.ts`.
- Add the fake and read-side conformance cases.
- Keep resolution untouched; call the adapter directly in tests.

Gate: `npm run typecheck`, `npm test`, read conformance green.

### Phase 2 — edits, line operations and history

- Add the edit verbs, line selection and history.
- Enable write conformance cases.
- Verify undo/redo against the fake and the CM6 sandbox.

Gate: full adapter conformance, focused CM6 e2e, no rich regressions.

### Phase 3 — resolver and e2e matrix

- Add the CM6 probe to `resolve.ts` before the rich fallback.
- Run the CM6 matrix shard; inspect every newly skipped or changed case.
- Add the focused CM6 e2e suite.

Gate: full e2e, 710-case matrix, smoke, metrics unchanged in the command layer.

### Phase 4 — performance and docs

- Cache text by document version; measure a 10k-line and 100k-line document.
- Document the adapter in `ARCHITECTURE.md`, update the roadmap, and note
  remaining limitations (`indent`, multi-cursor, history channel).

Gate: same full gates, no command-layer substrate checks, architecture test
green.

## 9. Risks and mitigations

| Risk | Mitigation |
| --- | --- |
| `cmTile` is private and may change | Probe chain; no tile access outside the bridge; rich fallback |
| History `undo`/`redo` commands are not on the view | Page-realm history chords, prove the change; otherwise `history: "keys"` and skip the case |
| `doc.toString()` is O(n) on large files | Cache by document version; measure before optimizing |
| CM6 page uses multiple selections | Main range only; document and decline multi-range edits |
| Read-only editors | Decline edits explicitly |
| CM6 updates language/indent config | `indent: false` in v1; use model commands later if exposed |
| Isolated-world/Xray differences | All bridge code runs in the page realm; primitives only |

## 10. Acceptance criteria

- `adapterFor` returns `CM6Adapter` for a probeable CM6 root.
- A failed probe keeps the current rich behaviour and never edits CM6's
  virtualised DOM as flat text.
- All applicable adapter conformance cases pass; skipped cases are limited to
  `indent`, `softLine` and (if necessary) editor-authored history.
- The full CM6 e2e shard, the 710-case matrix and the 16-check smoke stay green.
- Command modules still have zero substrate checks.
- The bridge and adapter together are smaller and simpler than the current
  CM6-specific rich workarounds; if they are not, the plan stops and the rich
  adapter remains the answer.

## 11. Open questions

1. Can the current CM6 version expose a reliable view without `cmTile` on real
   sites, or is it fixture-only?
2. Is there a supported way to call CM6's history commands from the page realm,
   or is the synthetic chord the only channel?
3. How does `openLine` interact with CM6 indentation/autoindent extensions?
4. What is the acceptable first-read cost for large documents, and does the
   version cache remove enough of it?
5. Does any real target use multiple selections in a way that Vim commands
   should preserve?
