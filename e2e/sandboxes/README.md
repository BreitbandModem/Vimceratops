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
- `skip` — matrix case ids that do not apply to this editor (for example a
  linewise put on a single-line bar). They print as `..` and do not run.
- `heavy` — run only when `SANDBOX_HEAVY=1`, keeping the default fast path small.
- `assets` — directory of extra assets served at `/assets/<id>/`.
- `knownFailures` — matrix case ids this editor is known to fail. They run
  as expected failures, so the suite stays green while the summary table shows
  the gap. When one starts passing the test fails: remove the id from the list.

## Matrix

The generic suite has two matrices.

The **edit matrix** runs `x`, `3x`, `r`, `D`, `dd`, `2dd`, `diw`, `ciw` +
text + Escape, `yiw`, `p`, `u` + redo, visual `d`, and a mouse selection + `d`.
Each case asserts the editor's model text and the mode it returns to.

The **navigation matrix** asserts the model caret/selection, not only the
text: `h`/`j`/`k`/`l`, counts, `w`/`b`/`e`/`ge`, `W`/`B`/`E`/`gE`, `0`/`^`/`$`,
`gg`/`G`, `f`/`t`/`F`/`T`/`;`/`,`, `{`/`}`, `%`, visual character/word/line
motions, `o`, and operator forms such as `dw`, `dW`, `d0`, `d$`, `dG`, `dgg`.
It uses a punctuation-rich fixture so word (`w`) and WORD (`W`) boundaries
differ. A correct command must move the caret; a no-op fails even if the
document text is unchanged.

Summary tables are printed after the suite:

```
edit matrix
editor        x  3x     r  D  dd 2dd    diw ciw yiw p   u  visual mouse
prosemirror   ok ok     ok ok ok xfail  ok  ok  ok  ok  ok ok     ok
quill         ok xfail  ok ok ok xfail  ok  ok  ok  ok  ok ok     ok
slate         ok xfail  ok ok ok xfail  ok  ok  ok  ok  ok ok     ok
lexical       ok xfail  ok ok ok xfail  ok  ok  ok  ok  ok ok     ok
cm6           ok xfail  ok ok ok xfail  ok  ok  ok  ok  ok ok     ok
ace           ok ok     ok ok ok xfail  ok  ok  ok  ok  ok ok     ok
datadog       ok xfail  ok ok ok ..     ok  ok  ok  ..  ok ok     ok

navigation matrix (excerpt; the suite prints every case)
editor        char word big-word line-bounds find visual-word visual-swap
prosemirror   ok   ok   ok       ok          ok   ok          ok
quill         ok   ok   ok       ok          ok   ok          ok
slate         ok   ok   ok       ok          ok   ok          ok
lexical       ok   ok   ok       ok          ok   ok          ok
cm6           ok   ok   ok       ok          ok   ok          ok
ace           ok   ok   ok       ok          ok   ok          xfail
datadog       ok   ok   ok       ..          ok   ok          ok
```

Cells are `ok`, `xfail` (a registered gap), `fail`, or `..` (not run). The
tables are the bug list. Editor-specific model assertions (for example the
Jira code mark surviving `x`) stay as separate cases keyed by registry id.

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
- `ace-code.js` — Ace with `useWorker: false`. The document is rendered by
  Ace and mirrored into a hidden textarea that holds only the visible lines.
- `datadog-pillbar.js` — a Datadog-like Druids rich search bar: one
  `contenteditable` line of inline pill atoms, each with an editable value,
  a word joiner and a non-editable remove control (hover chrome). It is plain
  DOM, not a framework: the page owns its text through `beforeinput` and
  removes a pill when its whole value is deleted, just as it does after
  typing the last character away.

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
- Ace's windowed textarea uses the editor's own Ctrl+D remove-line command for
  `dd`; movements send arrows for the mirrored range and fall back to Ace's
  own keys across lines; its mouse case is modeled through
  `window.selectRange`.
- Navigation is asserted through `window.caret()`/`window.range()`: character,
  line, word and WORD motions (`w`/`b`/`e`/`ge`, `W`/`B`/`E`/`gE`), counts,
  line/document bounds, find, paragraphs, brackets, visual motions, `o`, and
  operator forms. A motion that leaves the caret unchanged fails even when
  the text did not change.
- The Datadog pill bar keeps a character edit inside a pill, `diw`/`ciw` edit
  only the word inside a pill, a whole-value motion such as `diW` removes the
  pill as typing would, `x` leaves the surrounding pills intact, `dd` clears
  the line, and `cc` empties it for replacement.
