# Editor sandboxes

Model-faithful stand-ins for the editors behind the sites the Vim layer is
tested against. Most sandboxes run a real open-source editor framework and a
representative schema; the Datadog one reproduces a captured DOM shape. The
e2e suite drives them through Tridactyl's key mappings and asserts the
editor's own model, not only the DOM.

## Install and build

```sh
npm run sandboxes:install   # npm ci in this directory, once
npm run build:sandboxes     # writes e2e/sandboxes/dist/
```

The bundles are written to `e2e/sandboxes/dist/` and are gitignored.
`npm run test:e2e` runs `build:sandboxes` for you; run the install once
(first checkout or after a dependency change).

### Runtime

`npm run test:e2e` runs the matrix in five sandbox shards while the other
e2e suites use Jest workers. The page for one matrix sandbox stays loaded for
that sandbox's cases; only the editor document is reset between cases.

- `E2E_WORKERS` — non-matrix Jest workers, default half the CPUs (max 4).
- `E2E_SHARDS` — matrix processes, default 5 (max 5).
- `E2E_OVERLAP=0` — run the matrix shards and the rest sequentially to lower
  the peak browser count.
- `npm run test:e2e:serial` — the old single-process path, useful when
  diagnosing a timing-sensitive failure.

## Sandbox contract

Every bundle implements the same page globals so one matrix can drive it:

| Global | Meaning |
| --- | --- |
| `window.ready` | `true` once the editor is mounted |
| `window.docText()` | the editor's own text, not DOM text |
| `window.docJSON()` | model JSON for mark/block assertions |
| `window.selectionJSON()` | caret/selection for structure assertions |
| `window.placeAt(needle, offset)` | put the caret at a visible text position |
| `window.caret()` | the model caret as an offset into `docText()` |
| `window.range()` | `{ anchor, focus, text }` in the same coordinates, direction included |
| `window.selectRange(needle)` | optional: select `needle` for the mouse case, for editors that own their selection (Ace's hidden textarea, CM6's virtualized view) |
| `window.reset(text?)` | restore a known document (or the default) |
| `window.kind` | `"rich"`, `"code"`, or `"block"` |

The page is a shared minimal document: a `#editor` mount plus the bundle.
`reset(text)` must turn the matrix fixture's newlines into the editor's own
paragraphs/lines, so the generic suite can assert one expected string.
Editors with skins or workers can declare an `assets` directory; it is served
at `/assets/<id>/` for the bundle to load.

## Registry

`registry.ts` is the single list of sandboxes. `build.mjs` reads it, and
`e2e/editor_sandboxes.local.test.ts` iterates it. Adding an editor is a
source bundle plus a registry entry:

```ts
{
    id: "lexical",
    page: "/lexical",
    bundle: "lexical-basic.js", // source here, bundled to dist/lexical-basic.js
    kind: "rich",
}
```

Optional fields:

- `host` — serve the page from a real hostname so a site policy matches.
- `focus` — CSS selector to click when focusing; defaults to `#<editor>`.
  Use it when the editor's centre is non-editable chrome (a pill's remove
  control).
- `fixture` — text the shared matrix installs before each case; defaults to
  the multi-line canonical fixture. A single-line query bar sets its own.
- `supports` — surface features the editor exposes: `multiline`,
  `plainText`, `singleLine`, `brackets`, `lists`, `history`,
  `selectionDirection`, `wrapping`, `iframe`, `shadowRoot`. A case whose
  `requires` are not met prints `..` and the capability report says why.
- `capabilities.notApplicable` — `{ capabilityId: reason }` for a capability
  that cannot exist on this surface. The reason is required.
- `capabilities.knownBugs` — `{ capabilityId: issue }` for a declared
  capability this editor currently gets wrong. It prints as `bug` and counts
  against coverage until it is fixed.
- `knownFailures` — matrix case ids this editor is known to fail. They run
  as expected failures, so the suite stays green while the summary table shows
  the gap. When one starts passing the test fails: remove the id from the
  list and move the capability to `knownBugs` if it still has a gap.
- `skip` — matrix case ids that do not apply to this editor for a reason the
  capability report already records. Prefer `supports` and
  `capabilities.notApplicable`; `skip` is the last resort.
- `cases` — a focused site surface's allow-list. Only these case ids run, and
  every other capability is an explicit `..` for that sandbox.
- `heavy` — run only when `SANDBOX_HEAVY=1`, keeping the default fast path small.
- `assets` — directory of extra assets served at `/assets/<id>/`.

## Matrix

The generic suite has one matrix grouped by capability kind: edit, motion,
operator, visual, insert, search, history, register and edge. Cases assert the
editor's own model (text, caret, range or selection direction), never only the
DOM.

The edit/operator groups cover `x`, `3x`, `r`, `D`, `dd`, `2dd`, `d2w`,
`diw`, `ciw`, `yiw`, `p`, `cc`, `Y` + `P`, `u` + `<C-r>`, visual
delete/change/yank/put, linewise visual operations, text objects, find
operators and a mouse selection + `d`.

The motion groups cover character, line, word and WORD motions, counts,
line/document bounds, find, paragraphs (including blank-line paragraphs),
brackets (including nested pairs), page motions, single-line surfaces and
column preservation across blocks.

The remaining groups exercise search (`/`, `?`, `n`, `N`, `*`, `#`), insert
and open-line forms, list indentation (`>>`/`<<`, visual `>`/`<`), the
unnamed register, the Docs-like key-only surface, and edge cases: empty
documents, trailing blank lines, whitespace, Unicode, linewise deletes that
must not leave empty blocks, and a heavy long-document case.

Summary tables are printed after the suite, followed by the capability table:

```
Sandbox matrix (ok / xfail / fail / .. not run):
editor        x  3x  r  D  dd 2dd ...
prosemirror   ok ok  ok ok ok  bug ...
...

Capability coverage (ok / bug / .. n/a / site / unsup / GAP):
capability                      prosemirror quill slate ... textarea input notion
edit.delete-char                ok          ok    ok    ... ok       ok    ok
operator.line-count             bug         ok    ok    ... ok       ..    ok
register.named                  unsup       unsup unsup ... unsup    unsup unsup
```

Cells are `ok`, `xfail`/`bug` (a tracked gap), `fail`, `..` (not applicable),
`site` (covered by a dedicated site suite) or `unsup`. An unexplained `GAP`
fails `tests/matrix_coverage.test.ts`; a tracked bug prints in the report and
in `Tracked gaps` until it is fixed. The gate also fails on a tracked bug:
the matrix is expected to reach `0 bug`, `0 GAP`.

### Adding a capability

1. Add the capability to `e2e/sandboxes/capabilities.ts` with its command(s),
   mode keys and any surface requirements. Every command in
   `src/vim/commands.ts` must be declared by a capability or as internal.
2. Add a case metadata entry to `e2e/sandboxes/cases.ts` with the capability
   id in `covers`. If the capability is genuinely unavailable on a surface,
   add a reasoned `capabilities.notApplicable` entry to that sandbox instead;
   if it is broken but declared, add `capabilities.knownBugs` with the issue.
3. Add the `run` body in `e2e/editor_sandboxes.local.test.ts` under the same
   case id. The suite refuses to load when a metadata entry has no run body.
4. Run `npm test` (the browser-free coverage gate) and the sandbox suite:
   `npx jest --config jest.config.e2e.cjs --runInBand e2e/editor_sandboxes.local.test.ts`.
   Add `SANDBOX_HEAVY=1` to include heavy cases.

The production mode maps drive every case. Only the search prompt is replaced
by fixed-query test bindings; `TEST_ONLY_BINDINGS` and
`TEST_ONLY_BINDING_REASONS` in `capabilities.ts` make that explicit, and the
fidelity test rejects an unexplained override. Redo is the real `<C-r>`
chord, not a test-only `R` map.

## Editors

- `prosemirror-jira.js` — ProseMirror with an ADF-like inline code mark that
  renders as `<span class="code">`, plus Jira's backtick input rule.
- `quill-slack.js` — Quill/Delta, the framework Slack historically used for
  its composer, with inline code.
- `slate-discord.jsx` — Slate, the framework Discord's composer uses, with a
  Discord-like paragraph/code schema.
- `lexical-basic.js` — Lexical with rich text, history and lists. It keeps
  its own selection and reconciles the DOM after each update, with Lexical's
  double line break between block children.
- `codemirror-basic.js` — CodeMirror 6 with the standard basic setup. Its
  document lives in state and only the visible lines are rendered into a
  contenteditable.
- `codemirror5.js` — CodeMirror 5 with line wrapping. The document and visible
  cursor live on the instance exposed as `wrapper.CodeMirror`; the hidden
  textarea is only CM5's input mirror (CodePen's editor shape).
- `ace-code.js` — Ace with `useWorker: false`. The document lives in Ace's
  session; the hidden textarea is only the input mirror. The Vim layer
  resolves the Ace model surface for every command: reads from the session,
  writes through `session.replace`, and undo through Ace's own undo manager.
- `datadog-pillbar.js` — a Datadog-like Druids rich search bar: one
  `contenteditable` line of inline pill atoms, each with an editable value,
  a word joiner and a non-editable remove control (hover chrome). It is plain
  DOM, not a framework: the page owns its text through `beforeinput` and
  removes a pill when its whole value is deleted, just as it does after
  typing the last character away.
- `textarea-plain.js` — an ordinary `<textarea>` with no framework.
- `input-single-line.js` — a single-line `<input type="text">`; the registry
  declares `singleLine`, so linewise and paragraph cases are `..` rather than
  silent no-ops.
- `contenteditable-plain.js` — a hand-rolled contenteditable, one block per
  line, with no model to reconcile.
- `contenteditable-notion.js` — a Notion-like multi-root document: units carry
  `data-block-id` and `data-content-editable-leaf`, and the page owns its
  undo/redo history like the real block editor.
- `list-contenteditable.js` — a list-schema contenteditable: lines are `<li>`
  units and Tab/Shift+Tab nest and lift them, so `>>`/`<<` and visual `>`/`<`
  run against a real list surface.
- `docs-keyonly.js` — a Google-Docs-like key-only surface: the editable mirror
  lives in a hidden iframe and exposes the matrix contract through the top
  window. It runs only `site-keyonly`.

These sandboxes are approximations, not clones of the sites they model.
They reproduce the editor framework, schema and input behavior, or a captured
DOM shape. Site chrome, authentication, server state and proprietary plugins
are out of scope; those need the manual live-site checklist.

## What the model-specific tests check

`e2e/editor_sandboxes.local.test.ts` also pins:

- ProseMirror keeps the `span.code` mark across `x`, and Jira's backtick
  input rule runs while typing through Tridactyl's insert mode.
- Quill keeps its inline-code Delta across `x`.
- Slate accepts page-first deletes (`dw` and `x`): Slate only follows native
  `beforeinput`, so `deleteRichSelection` dispatches a synthetic
  `beforeinput` after the keydown is ignored by the page.
- ProseMirror's own history keys restore text and leave a collapsed caret.
- Opening lines and linewise put in a Slack-like composer do not send.
- Ace runs every command on the editor's own session through the model
  surface: motions, find, search, visual mode and linewise operators read
  and write the whole document, and `u`/`<C-r>` use Ace's undo manager. Its
  mouse case is modeled through `window.selectRange`.
- Navigation is asserted through `window.caret()`/`window.range()`: character,
  line, word and WORD motions (`w`/`b`/`e`/`ge`, `W`/`B`/`E`/`gE`), counts,
  line/document bounds, find, paragraphs, brackets, visual motions, `o`, and
  operator forms. A motion that leaves the caret unchanged fails even when
  the text did not change.
- The Datadog pill bar keeps a character edit inside a pill, `diw`/`ciw` edit
  only the word inside a pill, a whole-value motion such as `diW` removes the
  pill as typing would, `x` leaves the surrounding pills intact, `dd` clears
  the line, and `cc` empties it for replacement.
