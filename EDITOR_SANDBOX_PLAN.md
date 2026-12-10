# Editor sandbox plan

Snapshot: 2026-12-10. Status: Step 0 (harness), Step 1 (Datadog pill
fixture and fixes) and Step 2 (Tier 1 sandboxes) implemented. Datadog is
fixed for now. Step 3 next.

This plan expands the editor sandbox suite and uses it to drive bug fixing.
Step 0 is deliberately the harness itself: adding editors before the harness
is table-driven would multiply hand-written test files and build wiring. The
implementation order is: harness, the Datadog pill fixture, then editor
coverage in tiers.

It complements [NEXT_STEPS.md](NEXT_STEPS.md) (P5 feature growth),
[CM5_ADAPTER.md](CM5_ADAPTER.md) (deferred hidden-textarea adapter), and
[README.md](README.md) (current behaviour).

## Current state

Sandboxes live in `e2e/sandboxes/` and are exercised by
`e2e/editor_sandboxes.local.test.ts`:

| Editor | Sandbox | Framework |
| --- | --- | --- |
| Jira | `prosemirror-jira.js` | ProseMirror + ADF-like code mark |
| Slack | `quill-slack.js` | Quill 2 |
| Discord | `slate-discord.jsx` | Slate |
| Lexical | `lexical-basic.js` | Lexical rich text + history + lists |
| CodeMirror 6 | `codemirror-basic.js` | CodeMirror 6 basic setup |
| Ace | `ace-code.js` | Ace with a hidden textarea |
| Datadog query bar | `datadog-pillbar.js` | plain contenteditable pill atoms |

Observed compatibility with the current build:

| Editor | Normal-mode edits | Notes |
| --- | --- | --- |
| ProseMirror / Slate / Quill | work | covered by sandboxes; counts deferred |
| Lexical | work | covered by a sandbox; counts deferred |
| CodeMirror 6 | work | covered by a sandbox; counts deferred |
| Ace | work | covered by a sandbox; `dd` uses Ace's Ctrl+D; `2dd` deferred |
| Monaco | no | hidden textarea; model and selection not mirrored |
| CodeMirror 5 | no | deferred; hidden textarea is empty |
| Datadog query bar | work, fixed for now | custom contenteditable with pill atoms; covered by the Step 1 sandbox |

Harness problems fixed in Step 0:

- The README now uses the real `e2e/sandboxes/` paths and npm scripts.
- `test:e2e` builds the sandboxes first.
- `e2e/sandboxes/dist/` is gitignored; builds are not committed.
- Adding an editor is a bundle and a registry entry, not test-file surgery.

## Goals

1. Make one generic command matrix run against every sandbox.
2. Make adding an editor a registry entry plus a bundle, not a new test file.
3. Cover the input-pipeline families, not just brands, in priority order.
4. Use the matrix to triage and fix engine bugs with regression tests.
5. Keep the suite fast and deterministic; isolate heavy editors.

Non-goals: cloning proprietary sites, canvas editors (Figma/Miro), or
supporting every wrapper library. Site chrome/authentication stays manual.

## Step 0 — Harness

### 0.1 Sandbox contract

Every sandbox bundle must expose the same page globals:

| Global | Meaning |
| --- | --- |
| `window.ready` | `true` once the editor is mounted |
| `window.docText()` | the editor's own text, not DOM text |
| `window.docJSON()` | optional model JSON for mark/block assertions |
| `window.selectionJSON()` | optional caret/selection for structure tests |
| `window.placeAt(needle, offset)` | put the caret at a visible text position |
| `window.reset(text?)` | restore a known document (or re-navigate) |
| `window.kind` | `"rich"`, `"code"`, or `"block"` for the matrix |

The page template is shared: a minimal HTML document with `#editor`, the
bundle injected, and no site chrome. Editors that need assets (TinyMCE
skins, Monaco workers) declare an `assets` path in the registry.

### 0.2 Registry and parameterized suite

New `e2e/sandboxes/registry.ts`:

```ts
export interface Sandbox {
    id: string
    page: string
    bundle: string
    kind: "rich" | "code" | "block"
    /** Extra host mapping, e.g. jira.atlassian.net. */
    host?: string
    /** Cases this editor is known to fail; migrate to the matrix as fixed. */
    knownFailures?: string[]
}
```

`e2e/editor_sandboxes.local.test.ts` iterates the registry and runs the
shared matrix. Editor-specific model assertions stay as separate cases keyed
by `id` (e.g. the Jira code-mark assertion), so the generic suite remains
the majority.

### 0.3 Matrix

One shared command script per sandbox, driven by
`EditorSession.press`/`waitForMode`:

`x`, `3x`, `r`, `D`, `dd`, `2dd`, `diw`, `ciw` + text + Escape, `yiw`,
`p`/`P`, `u` + redo, visual `d`, mouse selection + `d`.

Each case asserts `window.docText()` (and `docJSON()` where it matters) and
the mode transition. The suite prints a summary table:

```
editor        x  3x  r  D  dd  2dd diw ciw yiw p  u  visual mouse
prosemirror   ok ok ok ok ok  ok  ok  ok  ok  ok ok ok     ok
quill         ok ok ok ok ok  ok  ok  ok  ok  ok ok ok     ok
slate         ok ok ok ok ok  ok  ok  ok  ok  ok ok ok     ok
lexical       .. .. .. .. ..  ..  ..  ..  ..  .. .. ..     ..
cm6           .. .. .. .. ..  ..  ..  ..  ..  .. .. ..     ..
ace           .. .. .. .. ..  ..  ..  ..  ..  .. .. ..     ..
```

The table is the bug list. A case that is expected to fail is listed in
`knownFailures` until it is fixed, so the suite stays green while the matrix
shows the gap.

### 0.4 Build and repo hygiene

- Add `e2e/sandboxes/dist/` to `.gitignore`; `git rm --cached` the three
  existing bundles.
- Add root scripts:
  - `"sandboxes:install": "npm --prefix e2e/sandboxes ci"`
  - `"build:sandboxes": "npm --prefix e2e/sandboxes run build"`
  - `"test:e2e": "npm run build:sandboxes && npm run build:test && npm run zip:test && jest --config jest.config.e2e.cjs --runInBand"`
- Fix `e2e/sandboxes/README.md`: `e2e/sandboxes`, npm not yarn, `npm ci`
  before the first build, bundles gitignored, one contract/registry section.
- Pin every sandbox dependency exactly (the file already uses exact
  versions). Bump deliberately.

### 0.5 Heavy editors

TinyMCE, CKEditor 5 and Monaco are large and have asset/worker needs. Put
them in a separate `editor_sandboxes_heavy.local.test.ts` (or a
`SANDBOX_HEAVY=1` gate) that self-hosts pinned assets and is not part of the
default fast path. Keep one browser session; reload pages instead of
starting new drivers.

### 0.6 Acceptance

- The three existing sandboxes run through the registry and matrix.
- `npm run test:e2e` builds sandboxes from a clean checkout after
  `npm run sandboxes:install`.
- `dist/` is untracked; the README is accurate.
- Adding a sandbox requires only: a bundle file, a registry entry, and (for
  special assets) an assets entry.

## Step 1 — Datadog pill fixture (implemented; fixed for now)

Add a rich-editor fixture built from the captured Datadog DOM: a
single-line `contenteditable` root whose children are `role="listitem"` pills
containing an editable value span, a word joiner, and a
`contenteditable="false"` delete-button container.

The fixture is in place and the reported Datadog bugs are fixed for now:
edits no longer disappear behind the pill chrome, quoted/multi-word pills
delete correctly, and `h`/`l` can cross a pill's trailing chrome.

This fixture exists for two reasons:

1. It pins the "non-editable chrome inside contenteditable" pattern that
   breaks the block model (`editorBlocks` picks the delete-button divs, so
   `blockCaret` is null and normal-mode edits no-op).
2. It pins the pill semantics requested for the real site:
   `x` deletes a character inside the pill; `diw`/`ciw` edit only the word
   inside it; a motion that covers the whole value (`diW`, or a text object
   spanning it) empties the pill, and the page removes it just as typing the
   last character would; `dd` clears the whole line.

Fix under test:

- `editorBlocks`: skip candidates under `[contenteditable="false"]`; compute
  leaves among the filtered candidates.
- `buildBlockText` / `blockBoundary`: skip non-editable subtrees/text.
- Whole-line paths (`delete_line`, `change_line`, visual-line) use editable
  text boundaries or a site hook, not element-level ranges that include
  chrome.
- No atom-specific text objects: ordinary word/text-object selection and the
  normal delete channel handle pills. A whole-token selection is deleted
  natively when the page consumes the key without editing, and an emptied
  token is removed, exactly as typing the last character would.

Acceptance: the fixture's matrix row passes for `x`, `r`, `D`, `diw`,
`ciw`, `yiw`, `dd`, `cc`, visual and mouse delete; a whole-value motion
removes the pill; registers contain the selected pill/line text. Regression
tests also cover quoted/multi-word pills and character movement across pill
chrome. The detailed design lives with the Datadog work; this plan owns the
fixture and its matrix row.

## Step 2 — Tier 1 sandboxes (implemented)

| Editor | Package(s) | Why now | Result |
| --- | --- | --- | --- |
| Lexical | `lexical`, `@lexical/rich-text`, `@lexical/list`, `@lexical/history` | Meta/Threads; distinct `beforeinput` and DOM reconciliation | matrix row, counts deferred (`3x`, `2dd`) |
| CodeMirror 6 | `codemirror` (+ `@codemirror/view`, `@codemirror/state`, `@codemirror/commands`) | modern code editor; verified compatible, pin it | matrix row, counts deferred (`3x`, `2dd`) |
| Ace | `ace-builds` | hidden textarea with document mirror; partial today | matrix row except `2dd`; `dd` fixed through Ace's own Ctrl+D |

Each got a registry entry, a bundle implementing the contract, and a matrix
row. The bundles stay small: Lexical rich text only, CM6 basic setup, Ace
with `useWorker: false`.

Fixes driven by the rows:

- **Ace `dd`**: the hidden textarea contains only the visible lines, so its
  windowed value cannot select a line boundary. `delete_line` now gives a
  site policy the first chance in the textarea path; Ace's policy sends its
  own Ctrl+D remove-line command. The yank text still comes from the mirrored
  line.
- **Ace click handling**: a press on Ace's rendered text layer targets a
  non-editable element, so the layer deactivated even though its textarea
  kept focus. A press that leaves the active editor focused is now treated as
  staying inside it, and the following mouseup can enter visual mode.
- **Ace navigation**: setting the hidden textarea's selection did not move
  Ace's real caret, so `h`/`j`/`k`/`l`/`w`/`b` appeared inert. Key-only
  mirror textareas now move the page's caret with one arrow per character
  while the target stays on the mirrored line; line moves use ArrowUp/Down,
  and off-line targets fall back to the page's semantic key. Word-end motions
  also got their own semantic key so `w` and `e` no longer share Ace's
  insert-mode word command.
- **Big words**: `W`/`B` and `E`/`gE` were missing from the normal, visual
  and operator maps, and the text model had only big-word ends. Added
  whitespace-delimited WORD motions, mapped `W`/`B` in all three modes, and
  kept `w`/`e` on separate semantic keys so Ace's insert-mode word command
  does not collapse them.
- **Visual navigation**: key-only mirrors now extend their real selection
  with Shift+Arrow (and Shift+ArrowUp/Down for line moves); Quill and Slate
  report selection direction through the native DOM selection.
- **Owned-selection mouse cases**: CM6 and Ace own their selection, so a
  synthetic DOM selection over rendered text does not reach their model. The
  optional `window.selectRange(needle)` contract helper models the drag, and
  the harness re-applies the range around the press/release pair.

### Navigation matrix

The edit matrix only proves edit commands; every case starts with
`placeAt`, so a broken `h`/`w`/`W` still left the row green. The suite now
also prints a navigation matrix and asserts `window.caret()` / `window.range()`
in `docText()` coordinates. Cases cover character/line/word/big-word motions,
counts, line/document bounds, find, paragraphs, brackets, visual
character/word/line motions, `o`, operator forms, and a contract self-check.

Ace cannot express whole-document paragraph/visual-line/direction state
through its one-line textarea mirror; those navigation rows are registered
`xfail` for Ace rather than silently passing. `dgg`/`dG` now go through the
visual-line machinery, so both include the caret's line as Vim does.

Remaining gaps are the deferred operator/repeat counts (`3x`, `2dd`) and the
Ace mirror limitations above.

## Step 3 — Tier 2 sandboxes

| Editor | Package | Why | Expected issues |
| --- | --- | --- | --- |
| CKEditor 5 | `ckeditor5` (classic build) | enterprise apps; custom model | ignores `execCommand`; needs native keys/beforeinput |
| TinyMCE | `tinymce` | WordPress/enterprise; classic editor is **iframe-based** | iframe focus/selection, own undo |
| Trix | `trix` | Basecamp/Rails; small | custom element, block boundaries |
| Editor.js | `@editorjs/editorjs` | block editors (Notion-like) | block selection and `dd` semantics |

Check licenses before vendoring: CKEditor 5 is GPL/commercial; TinyMCE's
license depends on the version. Test-only use is usually fine, but record
the decision in the sandbox README.

## Step 4 — Tier 3 / on demand

- **Monaco**: large, workers/assets, hidden textarea; not compatible today.
  Add only when a real target appears; self-host `monaco-editor/min/vs` and
  disable workers for basic editing.
- **Draft.js**: legacy; only for a concrete site.
- **Wrappers** (TipTap, Remirror, Milkdown, BlockNote, Novel, Plate): add
  only when a site uses one; they inherit ProseMirror/Slate behaviour.
- **CodeMirror 5**: deferred; see [CM5_ADAPTER.md](CM5_ADAPTER.md).

## Bug triage workflow

1. Run the matrix; read failures by row.
2. Classify each failure:
   - caret/block mapping (model reads),
   - write channel ignored (`execCommand`/keys/beforeinput),
   - linewise/range construction,
   - history/undo,
   - focus (iframe/shadow/custom element).
3. Fix the generic layer first. Add a site policy only for a framework
   quirk that cannot be generalized.
4. Add the failing matrix case as the regression test; remove it from
   `knownFailures`.
5. Update the compatibility table in the README (or a
   `SUPPORTED_EDITORS.md` if the README grows too long).

Prefer fixes that make two editors pass over fixes that special-case one.

## Risks

- **Bundle/build weight**: TinyMCE, CKEditor and Monaco are large; the heavy
  suite keeps the fast path reasonable.
- **Fidelity**: sandboxes model the framework and input behaviour, not a
  site's schema, chrome, or server state. Live-site checks remain necessary.
- **Version drift**: pin versions; a sandbox update is its own change with a
  matrix run.
- **Flakiness**: editors update asynchronously; use `waitFor`, not sleeps.
- **Licensing**: check CKEditor 5/TinyMCE before committing vendored assets.
- **Suite runtime**: one browser session, page reloads, and a separate heavy
  gate.

## Rollout

1. Harness (Step 0) — implemented.
2. Datadog pill fixture + fix (Step 1) — implemented; fixed for now.
3. Tier 1 bundles and triage/fix (Step 2) — implemented.
4. Tier 2 (Step 3), heavy suite split first.
5. Tier 3 only when a target appears.

## Open questions

- Should the compatibility matrix live in the README or a separate
  `SUPPORTED_EDITORS.md`?
- Is CKEditor 5/TinyMCE coverage wanted now, or only when an enterprise
  target appears?
- Do we want a CI job for the heavy suite, or keep it local/manual?
