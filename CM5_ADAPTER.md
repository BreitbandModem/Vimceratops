# CodeMirror 5 adapter design (deferred)

Snapshot: 2026-12-09. Status: **deferred** — not needed for Datadog.

> **Deferred.** This design was drafted before the Datadog editor was
> identified. Datadog is **not** CodeMirror 5: its Log Explorer query bar is
> a Druids `contenteditable` "rich search bar" with pill atoms, fixed by the
> generic block model plus a site atom policy. This document is kept as a
> reference for hidden-textarea editors (CM5, Ace, Monaco) if one becomes a
> target. CodeMirror 5 is legacy (the upstream repository was archived in
> April 2026) and is not on the roadmap.

This document designs editor-model support for hidden-textarea editors such
as CodeMirror 5 (CM5). It complements [NEXT_STEPS.md](NEXT_STEPS.md), which
lists Monaco/CodeMirror adapters as future work, and [README.md](README.md),
which describes the current engine.

## Why this design exists

Vimceratops has three ways to reach an editor's text:

1. the shared block model for `contenteditable` rich text
   (`src/vim/dom.ts`);
2. the plain `input`/`textarea` path, funnelled through `applyToElem`
   (`src/editor_utils.ts`);
3. site policies (`src/vim/sites.ts`) for per-site exceptions and the
   Docs-style key-only fallback.

None of these works when a framework owns the text and exposes only a decoy
`<textarea>` whose `value` is not the document. CodeMirror 5 is that shape:
the rendered lines are not editable, and the hidden textarea is used only
for focus, IME and clipboard plumbing.

The symptom that prompted this draft was every normal-mode command that
changes text (`dd`, `D`, `x`, `r`, `diw`, `ciw`, …) doing nothing while
visual-mode deletion worked. That symptom was later traced on Datadog to a
different cause (a `contenteditable` pill bar); the explanation below is
still accurate for CM5 sites. On a CM5 site the engine resolves the hidden
textarea and reads `textarea.value` (empty), not the document.

## Evidence

Reproduced against real editor libraries in headless Firefox with the
current extension build, driving trusted key events:

| Editor       | `x`       | `D`       | `dd`      | `diw`     | `r`       | visual `d` |
| ------------ | --------- | --------- | --------- | --------- | --------- | ---------- |
| CodeMirror 6 | works     | works     | works     | works     | works     | works      |
| CodeMirror 5 | **no-op** | **no-op** | **no-op** | **no-op** | **no-op** | **works**  |
| Monaco       | no-op     | no-op     | wrong     | wrong     | works     | **fails**  |

Only CM5 reproduces this symptom exactly. On CM5:

```
CodeMirror model:            "hello world foo"
hidden textarea .value:      ""
document.activeElement:      TEXTAREA (inside .CodeMirror)
```

Note: the Datadog Log Explorer is **not** in this table. Its live DOM is a
`contenteditable` search bar with pill atoms, so the CM5 diagnosis did not
apply there; see the Datadog pill-atom plan.

CM6 already works, so it needs no adapter. Monaco does not match the
visual-mode behaviour and is out of scope.

CM5's public instance handle makes a clean adapter possible:
`document.querySelector(".CodeMirror").CodeMirror` returns the editor
instance, with `getValue`, `getCursor`, `setSelection`, `posFromIndex`,
`indexFromPos`, `replaceSelection`, `undo`, `redo` and `getTextArea`.

## Requirements

- Normal-mode motions, operators and text objects, deletes, changes,
  replaces, put/open-line, yanks/registers, counts, search and visual mode
  must work on CM5.
- Plain inputs/textareas and contenteditable editors must keep exactly their
  current behaviour.
- The CM5 path must be tested as a real editor model, not only as DOM.
- Site-specific exceptions must still win over framework defaults.
- No hostname checks. The adapter matches by capability.

Non-goals: key-only/semantic-key changes (`SemanticKey`, `keyOnly`,
`preferKeys`, `dispatchSyntheticKey` stay as they are), Monaco/Ace support,
multi-cursor support, and `>>`/`<<` (indent is contenteditable-only today,
so this is not a regression).

## Design

### Layers

```
src/editor_utils.ts        pure guards: isTextInput, isTextArea, isHTMLElement
src/vim/text_control.ts    TextControl / EditorAdapter registry
src/vim/codemirror5.ts     CM5 detection, facade, history
src/vim/*.ts               command modules, via withTextControl
src/content.ts             hasEditorSelection via textControl
src/selection.ts           host-action snapshot/restore via textControl
src/vim/history.ts         adapter history + collapse guard via textControl
```

Dependency rules:

- `editor_utils.ts` stays a leaf and does not import `vim/`.
- `withTextControl` lives in `vim/text_control.ts` and imports only the pure
  guards from `editor_utils.ts`.
- `codemirror5.ts` imports types from `text_control.ts` with `import type`,
  so there is no runtime cycle.
- `sites.ts` is not imported by the adapter layer.

### Why not a `SitePolicy`

A `SitePolicy` is keyed by **site** and describes exceptions. The CM5 adapter
is keyed by **framework** and owns all text/caret/selection reads and writes
for that editor. Site policies have no read API, and adding one would force
every command to consult a policy. Keeping the adapter separate also lets the
same implementation serve any CM5 site, with a thin policy only where a site
needs a genuine exception.

### Why key-only stays a strategy

`TextControl` answers "what is the text and where is the caret". Key-only
answers "if the model is unusable, which real key produces this effect". They
are alternatives on the mutation channel. CM5 has a usable model, so
`keyOnly` is false and the native-key tables are untouched.

### `TextControl` and `EditorAdapter`

```ts
export interface TextControl {
    nodeName: "INPUT" | "TEXTAREA"
    readonly value: string
    readonly selectionStart: number
    readonly selectionEnd: number
    readonly selectionDirection: "forward" | "backward" | "none"
    setSelectionRange(
        start: number,
        end?: number,
        direction?: "forward" | "backward" | "none",
    ): void
    /** Only execCommand is used from ownerDocument by text branches. */
    readonly ownerDocument: {
        execCommand(command: string, showUI?: boolean, value?: string): boolean
    }
}

export interface EditorAdapter {
    id: string
    match(e: any): boolean
    control?(e: any): TextControl | null
    /** Page-owned history; null means "not mine". */
    history?(e: any, operation: "undo" | "redo"): boolean | null
}
```

- `editorAdapterFor(e)` returns the first matching adapter.
- `textControl(e)` returns the adapter facade when one matches, otherwise the
  element itself if it is an `INPUT`/`TEXTAREA`, otherwise `null`.
- `withTextControl(e, fn)` replaces `applyToElem` (see below).

### CM5 detection

```ts
function instanceFor(e: any): { cm: CodeMirror5; host: HTMLElement } | null {
    if (!e || e.nodeName !== "TEXTAREA") return null
    const host = e.closest?.(".CodeMirror")
    const cm = host?.CodeMirror
    if (!cm) return null
    if (typeof cm.getValue !== "function" ||
        typeof cm.replaceSelection !== "function" ||
        typeof cm.indexFromPos !== "function" ||
        typeof cm.posFromIndex !== "function") return null
    // Guard against an unrelated textarea inside a CM5 wrapper.
    if (typeof cm.getTextArea === "function" && cm.getTextArea() !== e)
        return null
    return { cm, host }
}
```

### The facade

The facade is a single source of truth for reads and writes, so registers,
counts and operators cannot drift from the DOM:

```ts
function controlFor(cm, textarea): TextControl {
    const index = (which: "anchor" | "head") =>
        cm.indexFromPos(cm.getCursor(which))
    const start = () => Math.min(index("anchor"), index("head"))
    const end = () => Math.max(index("anchor"), index("head"))
    const dir = () => {
        const a = index("anchor"), h = index("head")
        return a === h ? "none" : h < a ? "backward" : "forward"
    }
    return {
        nodeName: "TEXTAREA",
        get value() { return cm.getValue() },
        get selectionStart() { return start() },
        get selectionEnd() { return end() },
        get selectionDirection() { return dir() },
        setSelectionRange(a, b = a, direction = "forward") {
            const backward = direction === "backward"
            cm.setSelection(
                cm.posFromIndex(backward ? Math.max(a, b) : Math.min(a, b)),
                cm.posFromIndex(backward ? Math.min(a, b) : Math.max(a, b)),
                { scroll: true },
            )
        },
        ownerDocument: {
            execCommand(command, _showUI, value = "") {
                if (cm.getOption?.("readOnly")) return false
                if (command !== "insertText" && command !== "delete" &&
                    command !== "insertParagraph") return false
                cm.replaceSelection(
                    command === "insertParagraph" ? "\n" : value, "end")
                return true
            },
        },
    }
}
```

Notes:

- `selectionStart`/`selectionEnd` are the lower/higher indexes, matching DOM
  semantics. `selectionDirection` carries the active end, so `inputCaret`
  keeps working for backward selections.
- `getValue()` joins lines with `\n`, matching the engine's line model.
- `replaceSelection(text, "end")` leaves the caret after the change, which is
  what the textarea paths already assume.
- `readOnly` declines the write.

History:

```ts
export const codeMirror5Adapter: EditorAdapter = {
    id: "codemirror5",
    match: e => !!instanceFor(e),
    control: e => {
        const instance = instanceFor(e)
        return instance ? controlFor(instance.cm, e) : null
    },
    history: (e, operation) => {
        const instance = instanceFor(e)
        if (!instance) return null
        instance.cm[operation]?.()
        return true
    },
}
```

### `applyToElem` refactor

Delete `applyToElem` from `src/editor_utils.ts`. Move its behaviour to
`withTextControl` in `src/vim/text_control.ts`:

- `null` control → `fn(e)`, preserving today's fall-through for
  contenteditable and non-editors;
- a real `INPUT` → keep the temporary `type = "text"` swap;
- everything else → `fn(control)`.

The 51 call sites all live in `src/vim/`:

| File              | Calls |
| ----------------- | ----- |
| `vim/edit.ts`     | 4     |
| `vim/find.ts`     | 4     |
| `vim/motion.ts`   | 3     |
| `vim/operator.ts` | 4     |
| `vim/put.ts`      | 2     |
| `vim/search.ts`   | 2     |
| `vim/visual.ts`   | 20    |
| `vim/yank.ts`     | 2     |

No test imports `applyToElem`, so the rename has no test churn. A temporary
alias (`applyToElem = withTextControl`) keeps the build green between the
mechanical rename and the alias removal.

### Non-`applyToElem` readers

These bypass the seam today and would read the decoy textarea. They must use
`textControl(e)` as well:

- `src/content.ts` `hasEditorSelection` — mouse-selection → visual must see
  CM5's own selection.
- `src/selection.ts` `snapshotSelection`/`restoreSelection` — host actions
  must save and restore CM5's selection; `focusEditor` still focuses the
  hidden textarea.
- `src/vim/history.ts` `collapseRestoredSelection` — the undo guard must
  collapse the model's selection, not the decoy.
- `src/router.ts` `promptSearch` — capture the DOM range only for
  contenteditable editors. For text controls the editor keeps its own
  selection, and restoring a stale DOM range can overwrite it.

Resolution order stays: site policy first, then adapter, then generic.

```
history:   siteHistory(e, op) ?? editorAdapterFor(e)?.history(e, op) ?? native
text:      editorAdapterFor(e)?.control(e) ?? (INPUT|TEXTAREA) ?? null
visual:    document selection (contenteditable) | textControl (inputs)
```

## Behaviour after the adapter

| Command                        | Mechanism                                                   |
| ------------------------------ | ----------------------------------------------------------- |
| `h/l/w/b/0/^/$/gg/G`           | `setSelectionRange` on the facade                            |
| `x`, `X`, `D`, `dd`, `cc`, `C` | value slice + `setSelectionRange` + `replaceSelection`       |
| `diw/ciw/daw/yiw/i(/a"` …      | facade selection + `replaceSelection`                       |
| `r`                            | one-character facade selection + `replaceSelection(char)`   |
| `p/P`, `o/O`                   | facade selection + newline/text replacement                 |
| yank/registers/counts          | read from `cm.getValue()` slices                            |
| `/`, `n`, `N`, `*`, `#`        | facade value/selection                                      |
| visual (keys and mouse)        | facade selection, `replaceSelection("")`                    |
| `u` / redo                     | `cm.undo()` / `cm.redo()`                                   |

## Edge cases and limitations

- **Multi-cursor**: `setSelectionRange` collapses to one selection. Accepted
  for Vim semantics; document it.
- **Line separator**: assumes `cm.getValue()` joins with `\n` (CM5 default).
  A page setting `lineSeparator` to `\r\n` needs a follow-up.
- **Auto-indent**: `o`/`p` newlines use `replaceSelection`, so an
  indent-aware CM5 mode may add spaces. Same class of behaviour as a
  textarea in an indent-aware editor.
- **External updates**: `cm.setValue` and programmatic edits are picked up on
  the next read because the facade always calls `getValue()`.
- **`inputStyle: "contenteditable"`**: out of scope. Detection requires the
  textarea instance; such a page needs a different adapter.
- **Undo guard**: must go through `textControl`, or it writes the decoy
  textarea instead of the model.

## Alternatives considered

1. **Mark CM5 `keyOnly` and send native keys**
   (`Delete`, `Ctrl+Shift+K`, word selection via `Ctrl+Shift+Arrow`).
   Smaller, but operators, text objects, registers and counts stay
   approximate and differ from the rest of the engine. Rejected.
2. **Patch only the delete commands** (`x`/`D`/`dd`) with direct `cm` calls.
   Leaves motions, visual mode, registers and put/search inconsistent.
   Rejected.
3. **Refactor every command onto an `EditorBackend` interface** with
   `text()`, `caret()`, `selection()`, `replace()` and change all call sites
   to use it. Cleaner long term, but a large change; the duck-typed
   `TextControl` facade reuses the already-tested textarea code path.
   Deferred until a second model editor (e.g. Monaco) forces the abstraction.

## Testing strategy

### Unit (jsdom)

Add `installCodeMirror5()` to `tests/test_helpers.ts`: a `.CodeMirror`
wrapper, a hidden textarea, and a fake instance implementing
`getValue`/`getCursor`/`setSelection`/`indexFromPos`/`posFromIndex`/
`replaceSelection`/`undo`/`redo`/`getTextArea` over a simple line+ch model.

New `tests/codemirror5.test.ts`:

- `textControl` returns a facade over the model's value/selection.
- `withTextControl` routes to the facade; plain textarea and contenteditable
  behaviour is unchanged.
- `delete_under_caret`, `delete_to_line_end`, `delete_line`, `change_line`,
  `replaceChar`, `put_after` mutate the fake model.
- multi-line index mapping and backward selections.
- register text equals the removed slice.
- `undo`/`redo` dispatch to the instance.
- `snapshotSelection`/`restoreSelection` round-trip the facade.

### E2E sandbox

- Add `codemirror@5.65.16` to `e2e/sandboxes/package.json` and update the
  lockfile (`npm install` in that directory).
- New `e2e/sandboxes/codemirror5.js`, bundled like `prosemirror-jira.js`:
  - `CodeMirror(...)` with multi-line content and default `inputStyle`
    (the hidden textarea);
  - `cm.getWrapperElement().id = "editor"` so the test can click it;
  - expose `docText()`, `placeAt(needle, offset)`, `selectionJSON()`,
    `ready`, `cm`;
  - one assertion pins the decoy: the hidden textarea's `value` is `""`
    while `docText()` is non-empty.
- Register the entry in `e2e/sandboxes/build.mjs`.
- New `e2e/editor_codemirror5.local.test.ts`, modelled on
  `editor_sandboxes.local.test.ts`:
  - `x`, `3x`, `D`, `dd`, `2dd`, `diw`, `ciw` + text + Escape, `r`,
    `p`/`P`, `yy`/`yw` registers, multi-line indexes;
  - visual via Shift+Arrow then `d` (the trusted selection path that
    reproduces the current behaviour);
  - `u` and redo.
- Sandbox bundles are built manually today
  (`cd e2e/sandboxes && npm run build`); the test skips with a warning when
  the bundle is missing, matching the existing sandbox suite.

### Regression

- `npx jest --runInBand`
- `npm run typecheck`, `npm run build`, `web-ext lint`
- existing e2e suites, especially `editor_sandboxes`, the textarea suites
  and the rich-editor suites.

## Rollout

1. `refactor: add text control seam and withTextControl` — new module,
   mechanical rename, no behaviour change.
2. `feat: add CodeMirror 5 text control adapter` — adapter, history hook,
   non-seam reader updates.
3. `test: cover the CodeMirror 5 adapter` — jsdom tests, sandbox, e2e.

Manual verification on a CM5 page after step 2: open
<https://codemirror.net/5/demo/> (or a site confirmed with
`document.querySelector(".CodeMirror")?.CodeMirror`), confirm the focused
element is a `TEXTAREA` inside `.CodeMirror`, then exercise `x`, `3x`, `D`,
`dd`, `2dd`, `diw`, `ciw` + typing + Esc, `r`, `yiw`, `p`, `P`, `o`/`O`,
`u`, redo, `/`, visual `v` + motions + `d`, and mouse select + `d`.
Sanity-check a plain textarea and a CM6/ProseMirror editor for regressions.

## Pickup trigger

Pick this up only if a real CM5 (or other hidden-textarea editor) becomes a
target, or on explicit request. The durable test bed is a `codemirror@5.65.x`
sandbox under `e2e/sandboxes/`; live sites are for manual sanity only, and
versions move (CM5 is archived; CodePen and Dillinger have migrated to CM6 /
Monaco).
