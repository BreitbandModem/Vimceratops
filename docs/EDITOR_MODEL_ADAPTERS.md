# Editor model adapters

Status: historical proposal, superseded as the design response by
[EDITING_SURFACE_TARGET.md](EDITING_SURFACE_TARGET.md). Snapshot: 2026-12-12.
Kept as the original problem statement and option analysis.

This document decides whether Vimceratops should build on
[editor-adapter](https://github.com/tridactyl/editor-adapter), and defines the
optional layer that would replace the current workarounds for editors whose DOM
is not their document. It is a design and planning document; the current
runtime is described in [ARCHITECTURE.md](ARCHITECTURE.md), and open work is
tracked in [ROADMAP.md](ROADMAP.md).

Vocabulary used below:

- **Model** — the editor's own document, selection and history, reached through
  its JavaScript API rather than through the DOM.
- **Finder** — the small, per-editor piece of code that discovers an editor
  instance from an element.
- **Adapter** — a finder plus a uniform, synchronous, range-based view of a
  model.
- **DOM path** — today's engine: `Selection`, `execCommand`, `beforeinput`,
  synthetic keys and the block-text model.

## 1. Decision

1. **Do not build Vimceratops on top of editor-adapter as it exists.** Its
   interface is whole-buffer text plus a collapsed caret, used by Tridactyl's
   `:editor` command. Vim needs ranges, selections and undo grouping; the
   façade removes exactly those.
2. **Add an optional editor-model lane to Vimceratops.** It is synchronous,
   range-based, capability-detected, and used for normal and visual mode only.
3. **Keep the DOM path and the native key channel.** They remain the default,
   the fallback, and the only route for insert mode, IME and composition.
4. **Adopt per editor where a stable finder exists.** Ace first (the largest
   documented gap), then CodeMirror 6; CodeMirror 5, Monaco and Quill on
   demand; rich-text frameworks only per site, when the page exposes a handle.
5. **Keep site behaviour out of the adapter.** Page quirks stay in
   `SitePolicy`; only generic primitives are shared.
6. **Upstream to editor-adapter only after the interface survives the matrix**,
   and keep the existing four methods so Tridactyl is unaffected.

The short version: editor-adapter is a useful seed for the model layer, not the
foundation the engine is built on.

## 2. Why: the gap this closes

Today the engine handles editors in two ways:

- **DOM path** — read and write the live `Selection` and block text; let the
  page's own handlers apply the edit (`execCommand`, `beforeinput`).
- **`keyOnly` path** — for surfaces where the DOM is a lie, send the editor's
  own keys (`SitePolicy.keyOnly`, `sites.ts`).

Ace is the clearest example of the cost. Its hidden textarea mirrors only the
visible line, so `moveMirrorTo` steps one arrow key per character, line
deletion borrows `Ctrl+D`, and the e2e matrix declares whole families
unavailable (`e2e/sandboxes/registry.ts`): paragraphs, document operators,
counted linewise deletes, find operators, search, open-line and long documents.
Those are limitations of the channel, not of Ace.

The second signal is internal: the e2e sandboxes already expose a model
interface to the tests (`e2e/sandboxes/README.md`):

```text
docText()  selectionJSON()  range()  placeAt()
caret()    selectRange()    reset()
```

Production drives the DOM while the tests assert a model. The asymmetry is the
gap this plan closes.

## 3. What editor-adapter is, and is not

The package is a small MIT façade over editor instances. Its public interface
is:

- `getContent()` / `setContent(text)` — whole buffer
- `getCursor()` / `setCursor(line, column)` — collapsed caret only
- `getLanguage()`

It implements this for Ace, CodeMirror 5, CodeMirror 6 (opt-in, documented as
Chrome-only) and Monaco, with a `TextareaEditor` fallback whose own comment
says it "sort of works for contentEditable … there should really be a
contenteditable-specific editor".

| Concern | editor-adapter | What Vim needs |
| --- | --- | --- |
| Access | whole string + caret | live offsets, ranges, block structure |
| Selection | none | anchor+head, direction, visual ranges |
| Edits | replace whole buffer | insert/delete/put across ranges, keep inline marks |
| Undo | none | one operator = one undo unit |
| Async | `Promise` + page-script proxy | synchronous command path |
| Insert mode | not modelled | native keys, IME, autocomplete |
| Rich text | `innerText` / `innerHTML` | ProseMirror/Quill/Slate/Lexical block structure |
| Firefox | Ace/CM5 only in practice | Firefox is the only platform |
| Shadow DOM | selector walk cannot pierce it | supported |
| Maturity | no tests, no typings, stale `index.js` | typed engine, unit + e2e matrix |

Two packaging facts matter if this becomes a dependency:

- The generated `index.js` that consumers resolve is older than the TypeScript
  source. The last CodeMirror 6 fixes (May 2026) touched only `.ts`; the last
  `index.js` regeneration was in April 2026, and it still contains the
  `vmView` typo and a cursor read that treats a number as a position.
- There is no npm release and no `prepare` script; Tridactyl pins a git commit
  (`yarn.lock`) and imports the untyped package directly.

So even "use it for what it is capable of" needs small upstream repairs.

### 3.1 The only consumer: Tridactyl's `:editor`

Tridactyl has exactly one consumer of the package: the `:editor` ex command
(`src/excmds.ts`; the generated content bundle is a copy). It is not used by
insert/input-mode editing, the Vim layer, hints or anything else, and
`src/excmds.test.ts` mocks it.

The command implements an edit-in-`$EDITOR` round trip, bound to `<C-i>` in
`imaps` by default; input mode inherits the same map:

```mermaid
sequenceDiagram
    participant U as User
    participant T as Tridactyl content script
    participant A as editor-adapter
    participant P as page editor
    participant N as native messenger
    participant V as $EDITOR

    U->>T: C-i in insert/input mode
    T->>T: getLastUsedInput and isTextEditable
    T->>A: getEditor(elem, preferHTML)
    A->>P: getContent and getCursor
    P-->>A: whole text and line/column
    A-->>T: text, position
    T->>N: temp(text, hostname)
    N-->>T: temp file path
    T->>N: editor(file, line, column)
    N->>V: run editorcmd with %f %l %c
    V-->>N: exit code and saved file
    N-->>T: code and content
    alt exit code is 0
        T->>A: setContent(content)
        A->>P: replace the whole document
        T->>A: setCursor(original position)
        A->>P: move caret
    end
    T->>T: remove .TridactylEditing
```

Step by step:

1. Resolve the last focused editable element and mark it with a
   `.TridactylEditing` class, a background highlight from
   `src/static/css/content.css`.
2. Require the native messenger (`nativegate`).
3. `getEditor(elem, { preferHTML: editorusehtml })` selects the adapter.
4. `getContent()` and `getCursor()` read the buffer and caret.
5. `Native.temp(text, document.location.hostname)` writes a temp file.
6. `Native.editor(file, ...pos)` runs `editorcmd` — auto-detected by
   `getBestEditor` or set by the user — substituting `%f`, `%l` and `%c`, and
   waits for the process to exit.
7. On exit code 0 the read-back content is written with `setContent()` and the
   caret is restored with `setCursor()`. A non-zero exit (`:cq`) leaves the
   field untouched.
8. The highlight is removed and the command returns `[file, content]`, so it
   composes with user aliases such as
   `alias editor_rm composite editor | jsb -p tri.native.run("rm -f …")`.
9. A `beforeunload` guard stops a navigation from losing the buffer while the
   external editor is open.

What each capability is used for:

| Capability | Use in `:editor` |
| --- | --- |
| `matches` | Pick Ace/CM5/CM6/Monaco instead of the textarea fallback |
| `getContent` | Export the whole document to the temp file |
| `setContent` | Import the edited buffer back |
| `getCursor` | Seed `%l` and `%c` in `editorcmd` |
| `setCursor` | Restore the caret to where the session started |
| `preferHTML` | `editorusehtml` per-site escape hatch: edit `innerHTML` instead of `innerText` |
| Exit code | Write-back gate |

What it does **not** do: no ranges or selections, no incremental synchronisation,
no partially applied edits, no undo integration, and no attempt to learn where
the external editor left the cursor (there is a TODO to ask). `setContent`
replaces the whole document.

This is the design pressure the package was built under: take one editable
surface out as a string, edit it elsewhere, put it back. Vimceratops needs the
opposite — read the live document, compute a range, apply one edit with the
page's own undo semantics. So Tridactyl is evidence for this plan's conclusion,
not against it: the finder and primitive façade are proven, and the
range/selection layer would be additive, leaving `:editor` unchanged.

## 4. Reachability: which editors can be adapted

The finder, not the editor API, decides whether an adapter is possible from a
content script. Public APIs are only public to code that shares the library's
module instance; from an extension, the practical entry point is often a DOM
back-reference.

| Surface | Finder used in practice | Model | Stability |
| --- | --- | --- | --- |
| Ace | `textarea.closest(".ace_editor")`, then `el.env.editor` or page-global `ace.edit(el)` | session/document/selection | medium-high |
| CodeMirror 6 | `el.cmView` / `el.cmTile` back-reference; `EditorView.findFromDOM` only if the page's class is reachable | state, transactions, history | medium |
| CodeMirror 5 | `el.CodeMirror` | `getValue`, `setSelection`, undo manager | high (archived) |
| Monaco | page-global `monaco.editor.getEditors()` or `data-uri` + `getModel` | model, `executeEdits`, undo stops | medium |
| Quill | page-global `Quill.find(el)`, else an internal back-reference | Delta, selection, history | medium |
| ProseMirror / TipTap | no public DOM-to-view handle; `pmViewDesc` or app globals | transactions | low |
| Lexical | `el.__lexicalEditor` or React context | commands, history | low |
| Slate | editor lives in React state | transforms | none from the DOM |
| Notion / Docs canvas | private internals / canvas | — | none |

Consequences:

- **Code editors are the reliable win.** Their finders are long-standing and
  already how editor-adapter works.
- **Rich text is per site, behind a flag.** Do not claim general rich-text
  coverage; `ProseMirror`, `Slate` and `Lexical` are not addressable from the
  DOM in a supported way. Quill is the exception when its class is global.
- **A finder may be internal.** Wrapping a private back-reference is
  acceptable if it is isolated, feature-detected, covered by an e2e bundle and
  cheap to remove.

## 5. Design

### 5.1 Lane, not replacement

```mermaid
flowchart TD
    Key["key event"] --> Router["content.ts router"]
    Router --> Command["Vim command"]
    Command --> Model{"editor model<br/>available?"}
    Model -->|"yes, normal/visual"| Adapter["EditorModel<br/>(synchronous, ranges)"]
    Adapter --> Api["Ace / CM6 / CM5 / Monaco / Quill"]
    Model -->|"no"| Dom["DOM + Selection<br/>(block model)"]
    Dom --> Rich["contenteditable and<br/>frameworks without a handle"]
    Command -->|"insert mode"| Native["native key / IME channel"]
```

The model lane is an optimisation for the commands that need it. It never
handles typing, and it never becomes the only way to reach an editor.

### 5.2 Interface

Offsets are UTF-16 code units, the same unit as
`HTMLTextAreaElement.selectionStart`, CodeMirror 6 offsets and the engine's
textarea path. Line/column conversion is the adapter's job, not the engine's.

```ts
/** A synchronous view of one editor's own document. */
export interface EditorModel {
    /** Stable id for diagnostics and e2e assertions. */
    readonly id: string
    getText(): string
    /** anchor/head, not a collapsed caret: visual mode needs direction. */
    getSelection(): { anchor: number; head: number }
    setSelection(anchor: number, head?: number): boolean
    /** Replace one range as one edit. Visible text only, no markup. */
    replaceRange(from: number, to: number, text: string): boolean
    /** Best-effort undo grouping around one Vim operation. */
    transaction?<T>(fn: () => T): T
    undo?(): boolean
    redo?(): boolean
    focus(): void
    scrollIntoView?(offset: number): void
}

/** A finder plus a factory. Detection order is explicit. */
export interface EditorModelAdapter {
    id: string
    matches(elem: HTMLElement): boolean
    create(elem: HTMLElement): EditorModel | null
}
```

Rules:

- `create` returns `null` on any failure. A broken finder falls back; it never
  throws into the key loop.
- Reads are synchronous. Writes return `false` when the editor rejected them,
  so the caller can fall back to keys on the same command.
- `getText()` may be cached by the adapter or the engine, keyed by a version or
  by the last write. Long documents must not be re-read on every key repeat
  without measurement.
- No markup. For rich text with a Delta/model, the adapter exposes plain text
  until a richer contract is justified.

### 5.3 Resolution order

The existing order is site motion overrides, site edit hooks, generic DOM,
key fallback. Proposal:

```mermaid
flowchart LR
    Start["command on element"] --> Model{"model adapter<br/>matches?"}
    Model -->|"yes"| Run["run on EditorModel"]
    Model -->|"no"| Hook{"SitePolicy hook<br/>handles it?"}
    Hook -->|"yes"| Site["site-specific edit"]
    Hook -->|"no"| Dom{"DOM model<br/>can answer?"}
    Dom -->|"yes"| Selection["Selection / block text"]
    Dom -->|"no"| Keys["native key fallback"]
```

Model first, because a surface with a real model is the most faithful channel.
Site hooks remain for pages where the model cannot express the operation
(async commit, page-owned history, structural deletes) and for surfaces with
no model at all. Precedence is an implementation detail to settle in phase 0;
the invariant is that every step can decline and pass control down.

### 5.4 Page realm and trust

Firefox content scripts see Xray wrappers; page-owned properties and methods
need `wrappedJSObject`. The engine already compiles key and `beforeinput`
dispatchers in the page realm and caches them per window
(`pageKeyDispatcher`, `pageInputDispatcher` in `dom.ts`). Adapters use the same
pattern:

- compile **static** functions with `wrappedJSObject.eval`; never interpolate
  page text or user input;
- keep the model object in the page realm and cross the boundary with
  primitives (`string`, `number`, `boolean`) or `cloneInto` for structured
  results;
- cache per window and per element;
- fall back to the DOM path when realm access fails.

No `<script>` tags, no `document.head` injection, no page-realm source text.
This keeps the current no-network, no-page-script posture and avoids most CSP
and Trusted Types failures.

Chromium will need a MAIN-world content script or a `platform.ts` equivalent;
that is already a roadmap portability item and not a prerequisite for Firefox.

### 5.5 Normal-mode sequence

```mermaid
sequenceDiagram
    autonumber
    participant U as User
    participant R as Router
    participant A as EditorModel
    participant E as Ace
    U->>R: d2w
    R->>A: getText() and getSelection()
    A->>E: session document and selection
    E-->>A: text, anchor, head
    A-->>R: primitives
    R->>R: compute delete range
    R->>A: replaceRange(from, to, "")
    A->>E: document replace
    E-->>A: ok
    R->>A: setSelection(from)
```

Insert mode never enters this diagram: it remains a native key path.

### 5.6 Granularity: one DOM core, per-editor profiles

The model lane raises a wider question: should the manipulation interfaces the
engine already has for the DOM also live behind the surface, with a focused
implementation per editor, even when that implementation still goes through
the DOM? The answer is to **broaden the contract, not duplicate the
implementation**. The right axis is the substrate, not the product name.

#### Separate the layers

| Layer | Decides | Per editor? |
| --- | --- | --- |
| Vim semantics | what `dd`, `w`, `ciw` mean; counts, registers, text objects | **Never** |
| Text model | where lines, blocks and units are | Mostly generic; per-site structural hooks |
| Edit mechanism | how a computed edit reaches the document | Per substrate: flat, DOM, model |
| Strategy | which channel to use when several work | Per profile: channel order, settle, history |
| Finder | how to reach the instance | Per editor |

Rich-text frameworks do not have different DOM editing primitives. ProseMirror,
Quill, Slate and Lexical all consume `beforeinput`, `execCommand`, DOM
mutations and native keys. What differs is preference and failure mode:
`beforeinput` first or `execCommand` first, native Backspace for the last
block, async commit, model-owned history. Those are knobs. Code editors have
no DOM editing channel at all, so they get their own drivers.

#### What per-editor DOM adapters would cost

```mermaid
flowchart TD
    C["Vim commands"] --> Ace["Ace adapter<br/>model"]
    C --> PM["ProseMirror adapter<br/>DOM edit code"]
    C --> Q["Quill adapter<br/>DOM edit code"]
    C --> S["Slate adapter<br/>DOM edit code"]
    C --> G["generic adapter<br/>DOM edit code"]
    Ace --> A["Ace API"]
    PM --> D["DOM + events"]
    Q --> D
    S --> D
    G --> D
```

The four DOM boxes are the same logic copied. That duplicates the hardest,
most bug-prone code: `deleteRichSelection`, `deletionOutcome`,
`keepChangeCaret`, placeholder and soft-line handling, the
`beforeinput`/`execCommand` fallback chain, selection restoration and key
synthesis. Copies drift, framework updates become N fixes, the matrix grows
variants of the same case, and Vim semantics start to diverge because each
adapter interprets `dd` slightly differently. A façade should hide complexity,
not relocate it N times.

#### The shape to build

```mermaid
flowchart TD
    C["Vim commands<br/>modes, motions, operators, registers"] --> T["Text model<br/>flat / blocks / units"]
    T --> S["EditingSurface<br/>offsets, selection, applicators"]
    S --> Flat["flat driver<br/>input / textarea"]
    S --> Dom["DOM driver<br/>Selection + beforeinput / execCommand"]
    S --> Model["model driver<br/>Ace / CM6 / Monaco"]
    Dom --> Profiles["per-editor profiles<br/>channel order, settle, history, hooks"]
    Flat --> Value["value + selectionStart"]
    Dom --> Page["contenteditable frameworks"]
    Model --> Api["editor API"]
```

The contract has two tiers:

1. **Primitives** — `text()`, `selection()`, `setSelection(anchor, head)`,
   `replaceRange(from, to, text)`, `focus()`, `scrollIntoView(offset)`,
   optional `undo()`/`redo()` and `nativeKey(spec)`.
2. **Semantic applicators** — `deleteUnit(range, kind)`, `openLine(before)`,
   `indentLine(delta)`, with generic implementations over the primitives and
   overrides where a page needs its own structural channel.

The engine decides *what* to delete; the surface decides *how* to apply it.
`dd` computes the line range in the engine and calls
`deleteUnit(range, "line")`. The default replaces the range; Ace overrides it
with its own remove-line; Notion overrides it with block-clear plus Backspace.
The Vim meaning of `dd` never leaves the engine.

`EditorModel` in 5.2 is the model driver's slice of this contract. The flat
and DOM drivers implement the same primitives; profiles supply strategy; the
applicators are optional, so phase 1 does not need them.

#### Profiles, not copies

A DOM editor with quirks gets one small, mostly declarative file:

```ts
const proseMirror: SurfaceProfile = {
    insert: ["beforeinput", "execCommand"],
    delete: ["beforeinput", "keys"],
    history: "execCommand",
    settleMs: 0,
    // only where the generic applicator is demonstrably wrong
    deleteUnit(range, kind) { /* … */ },
}
```

Escalation rule:

- **Different calls to a different API** → a driver (Ace, CM6, Monaco).
- **Same calls, different order, fallback or wait** → a profile.
- **A different meaning for a command** → engine or site policy, never the
  surface.
- **A profile that needs its own insert/delete pipeline and ordering** has
  outgrown "profile"; promote it to a driver.

#### What is shared and what stays here

- **Shareable:** the contract and the model drivers. Tridactyl's `:editor`
  keeps its four methods as a thin layer over the range API.
- **Local:** the DOM driver and the profiles. They encode browser and page
  behaviour, not editor APIs; pushing them upstream would make editor-adapter
  a different project.
- **Never shared:** Vim semantics or the block model.

Section 8.1 turns this split into a package decision and defines when the
surface would become a package of its own.

## 6. Integration points

Proposed file layout:

- `src/vim/adapters/types.ts` — `EditorModel`, `EditorModelAdapter`, and the
  `EditingSurface` / `SurfaceProfile` contract from 5.6.
- `src/vim/adapters/index.ts` — registry, detection order, `modelFor(elem)`,
  fallback and diagnostics.
- `src/vim/adapters/realm.ts` — page-realm compilation helpers, sharing the
  caching discipline of `pageKeyDispatcher`.
- `src/vim/adapters/ace.ts`, `cm6.ts`, `monaco.ts`, `cm5.ts`, `quill.ts` — one
  finder and factory each.
- `src/vim/surface.ts` (optional) — the flat and DOM drivers and the
  per-editor profiles behind the contract, so command modules stop branching
  on element type. This is the largest refactor and can land after the first
  adapter proves the shape.

Command modules that benefit first: `motion.ts` (read + caret), `search.ts`
(read + caret + scroll), `edit.ts` and `operator.ts` (ranges), `visual.ts`
(anchor/head), `put.ts` (ranges), `reveal.ts` (scroll).

What does **not** change: `target.ts` targeting, the key pipeline, mode state,
the badge, site policies, insert-mode routing and the block model for
contenteditable.

## 7. Staging and acceptance criteria

| Phase | Scope | Exit criteria |
| --- | --- | --- |
| 0. Contract | Primitives (`EditorModel`, `EditingSurface`), registry, page-realm helper, fake adapter and unit tests. No production behaviour. | Unit tests cover accept, decline, throw and fallback. `npm test` and `npm run typecheck` clean. |
| 1. Ace read | `getText`, `getSelection`, `setSelection`, `focus`, `scrollIntoView`; normal-mode motions, search jumps. No range edits yet. | `motion.paragraph`, `operator.paragraph` (read path), `search.*` and long-document cases pass on the Ace sandbox; remove the corresponding `notApplicable`/`skip` rows. |
| 2. Ace ranges | `replaceRange`, undo grouping, visual and linewise ranges. | `operator.document`, `visual.linewise`, `edit.delete-line-count`, `operator.line-count`, `operator.find` and `visual.swap` pass or have a written reason they cannot. `u` after each operator is one step. |
| 3. CM6 | Same contract via a CM6 finder and transactions. | CM6 matrix has no `keyOnly` exclusions left except those justified by the surface. |
| 4. Wider code editors | CodeMirror 5, Monaco, Quill on demand. | Each lands with its own sandbox and a measured win; none is speculative. |
| 5. Rich text | Per-site opt-in only where a handle exists. | A single site test proves the win; default remains the DOM path. |
| 6. Upstream | Ship the contract primitives and code-editor drivers to editor-adapter. | Tridactyl and Vimceratops use one implementation; existing four methods unchanged. |

The broader `EditingSurface` layer from 5.6 is not a separate phase. Drivers
adopt the primitives as they land, and the semantic applicators arrive only
when a driver needs them.

Guardrails for every phase:

- The full unit and e2e suites stay green with the model lane disabled.
- A test-only setting can force the DOM path, so regressions are attributable.
- Insert mode, IME, autocomplete, undo and clipboard tests run unchanged.
- No command may regress from "works" to "needs an adapter".

## 8. Upstreaming to editor-adapter

Worth upstreaming, because it is the same primitive both projects need and
avoids a fork:

1. A range/selection API (`getSelection`, `setSelection`, `replaceRange`,
   `insertText`) with `getContent`/`setContent`/`getCursor`/`setCursor`
   implemented on top.
2. A CM6 finder that handles `cmView` and `cmTile`, plus correct line/column
   offsets.
3. Firefox-safe realm access without `<script>` injection.
4. A regenerated `index.js`, a real ESM/type build and a `types` entry.
5. A test suite (jsdom for the façade, a browser fixture per editor) and CI.
6. A published npm version, so Tridactyl can stop pinning a git commit.

Keep local: the flat and DOM drivers, the per-editor profiles, `SitePolicy`,
insert mode, the block-text model, Vim semantics and anything that encodes how
a specific page commits edits. Those are not generalisable and would make the
shared package less useful.

Compatibility rule: the four existing methods keep their signatures and
behaviour; the range API is additive and optional. A consumer that only wants
`:editor` sees no change.

Licensing: editor-adapter is MIT, Vimceratops is Apache-2.0. Code can be
shared in either direction; copied code needs a line in [NOTICE.md](../NOTICE.md)
and the adapter's MIT notice.

### 8.1 Package boundary: model drivers vs editing surface

Upstreaming the model drivers is not the same as upstreaming the whole
surface. The boundary to draw:

```mermaid
flowchart TD
    V["Vimceratops engine<br/>Vim semantics"] --> S["EditingSurface<br/>applicators + profiles"]
    S --> F["flat driver<br/>input / textarea"]
    S --> D["DOM driver<br/>Selection + beforeinput / execCommand"]
    S --> E["editor-adapter<br/>EditorModel primitives"]
    E --> A["Ace driver"]
    E --> C["CM6 driver"]
    E --> M["Monaco / CM5 / Quill"]
    T["Tridactyl :editor"] --> E
```

| Component | Home | Reason |
| --- | --- | --- |
| Primitive contract | **editor-adapter** | Both projects need text, selection, ranges and replace; it is the common vocabulary. |
| Model drivers | **editor-adapter** | Same finder and API knowledge; already half there. |
| Flat driver | **vimceratops** | `value` + `selectionStart`, not an editor API. |
| DOM driver | **vimceratops** | Browser editing mechanism (`beforeinput`, `execCommand`, keys), not an editor API. |
| Profiles | **vimceratops** | Page quirks; would make the shared package a different project. |
| Applicators | **vimceratops** | Generic defaults over the primitives; only the engine knows what a line means. |
| Vim semantics | **vimceratops** | Never shared. |

The important nuance is that "the same interface" means the **primitives**,
not the whole surface:

- `EditorModel` is the shared contract. Model drivers implement exactly this.
- `EditingSurface extends EditorModel` with the optional applicators and
  profile metadata from 5.6. The surface implements those; a model driver
  never needs to know what `deleteUnit` means.
- Tridactyl consumes only the primitive slice, so it never sees applicators or
  profiles.

That keeps model drivers honest — they are text/selection/ranges, not block
semantics — while giving Vimceratops one contract to code against.

#### Why not put everything in editor-adapter

- Its purpose is interacting with in-browser JS editor instances. The DOM
  driver is the opposite: no instance, just browser primitives and page
  behaviour.
- It would drag in profiles (Notion's settle, Docs' key recipe, Jira's redo),
  which are explicitly not generalisable.
- It would make a small, lightly maintained MIT package responsible for the
  most volatile part of Vimceratops.
- Tridactyl's needs (`:editor`, whole-buffer round trip) and Vimceratops'
  needs (live, ranged, undo-grouped edits) would keep pulling it in different
  directions.

#### Why not a new package yet

A separate `editor-surface` package is architecturally clean but has one
consumer. Release, versioning and boundary-design costs would be paid before
the boundary has been tested. Start with `src/vim/surface.ts` inside
Vimceratops, behind the same primitive contract, and extract only when one of
these becomes true:

1. Tridactyl, or another extension, wants the DOM or flat surface rather than
   just model access.
2. A second Vim-in-browser project wants the profiles.
3. The surface stabilises and starts being copied.

Until then, a separate package is speculative abstraction.

#### Conditions for upstreaming drivers

1. **Land the primitive contract here first** and let the Ace/CM6 matrix prove
   it; section 7 already gates upstreaming on that.
2. **Prepare editor-adapter** before moving code: a real build, `.d.ts`, tests,
   CI, an npm release, and the stale `index.js` fixed.
3. **Move one driver at a time** (Ace, then CM6), keeping Tridactyl's `:editor`
   regression tests and the Vimceratops sandbox matrix as the gate.
4. **Ship a conformance suite with the contract.** "Same interface" only means
   something if every driver passes the same text, selection, replace and
   undo-grouping tests.

Two conditions decide whether upstreaming is right at all:

- **Governance:** only upstream if there is a commitment to tests, CI and
  releases there. If editor-adapter stays a lightly maintained side project, a
  sibling package under the same ownership is the safer home for the drivers.
- **Scope discipline:** editor-adapter must reject DOM drivers and profiles.
  If it starts accepting page-specific knobs, the boundary has failed.

## 9. Risks and mitigations

| Risk | Mitigation |
| --- | --- |
| Finder drift (internal back-references) | One finder per editor, `try`/`catch`, feature detection, e2e against real bundles, removal is a one-file change. |
| Page-realm eval failures (CSP, Trusted Types) | Compile static functions via `wrappedJSObject.eval`, no script tags, fall back to the DOM path. |
| Undo grouping differs per editor | Optional `transaction`; test `u` after multi-step operators per adapter; fall back to native undo when grouping is unavailable. |
| Full-document read on every key repeat | Cache the text model with a version/change check; benchmark long documents before phase 2. |
| Controlled frameworks reject model edits | No model for React-owned editors unless the page exposes a transaction API; never mutate DOM behind a framework. |
| Multiple editors per page | Models are per element, cached per element, not per window. |
| Silent divergence between test and production | The sandbox contract stays the reference; add a test-only DOM-path switch and run both. |
| Shared package scope creep | Upstream primitives only; site behaviour stays here. |

## 10. Non-goals

- Replacing the key pipeline or the DOM path.
- Model-driven insert mode, IME or composition.
- Canvas Google Docs.
- Generic rich-text support without a public handle.
- Named registers, macros or any Vim feature that this layer does not unlock.
- A page-realm script injection mechanism.

## 11. Open questions

1. Where should the contract live first: `src/vim/adapters` or a separate
   package that editor-adapter can absorb later?
2. Is whole-text + offset enough, or do long-document motions need a
   `getLine(n)` / `lineCount` / range-read extension?
3. Who owns the transaction boundary for multi-command sequences (`3p`,
   `.`-repeat later): the command or the adapter?
4. Do we accept internal finders (CM6 back-reference, Monaco global) as the
   baseline, or require public handles and lose those editors?
5. Should `SitePolicy` keep a `model` hook, or should the adapter registry stay
   entirely separate from site policy?
6. What is the smallest test-only switch that proves fallback parity without
   doubling the e2e runtime?

## Appendix: greenfield contract

This appendix records the shape the abstraction would take if it were built
from scratch, independent of editor-adapter and of the staging plan. It is a
target, not a migration step: section 7 remains the plan of record, and the
staged interface in 5.2 is a subset of it. Nothing here requires a rewrite;
the migration can converge on it.

### One object, two sides

The reader and the writer belong to the same object because they must agree
on the same snapshot and version. Separating them into long-lived reader and
writer objects invites stale reads, races with async editors, and selections
that no longer match the text. The read side is an immutable `Snapshot`; the
write side is an `apply(plan)` call against a known version.

```mermaid
flowchart TD
    E["Vim engine<br/>modes, motions, operators, registers"] -->|"Snapshot + EditPlan"| S["EditorSurface"]
    S --> F["flat driver<br/>value + selectionStart"]
    S --> D["DOM driver<br/>Selection + beforeinput / execCommand"]
    S --> M["model drivers<br/>Ace / CM6 / Monaco"]
    D --> P["profiles<br/>channel order, settle, history, units"]
```

### Contract

Offsets are UTF-16 code units. The engine never holds DOM nodes or editor
instances; drivers translate offsets into whatever the editor needs.

```ts
type Offset = number // UTF-16 code unit, 0..text.length

interface EditorSurface {
    readonly capabilities: SurfaceCapabilities

    // Read side: one immutable snapshot for one command
    snapshot(): Snapshot

    // Write side: one plan, applied atomically where possible
    apply(plan: EditPlan, expectedVersion?: number): ApplyResult

    // Selection and viewport
    setSelection(anchor: Offset, head?: Offset): boolean
    focus(): void
    scrollIntoView(offset: Offset): void

    // Optional capabilities
    undo?(): boolean
    redo?(): boolean
    nativeKey?(spec: KeySpec): boolean
    transaction?<T>(label: string, fn: () => T): T
}

interface Snapshot {
    readonly text: string
    readonly version: number
    readonly selection: { anchor: Offset; head: Offset }
    readonly lines: readonly LineSpan[]       // logical lines
    readonly units?: readonly UnitSpan[]      // blocks / list items
}

// `next` is the offset after the line's break, so adjacent lines meet there.
interface LineSpan { from: Offset; to: Offset; next: Offset }
interface UnitSpan { from: Offset; to: Offset; kind: "block" | "item" }

interface EditPlan {
    from: Offset
    to: Offset
    text: string
    select?: { anchor: Offset; head?: Offset }
    kind?: "replace" | "linewise" | "block" // a hint, not semantics
    label?: string                          // "d2w" for grouping/debugging
}

type ApplyResult =
    | { applied: true; version: number; settled?: Promise<void> }
    | { applied: false; reason: "stale" | "unsupported" | "rejected" }

interface SurfaceCapabilities {
    substrate: "flat" | "dom" | "model"
    selectionDirection: boolean
    units: boolean
    history: "editor" | "execCommand" | "keys" | "none"
    commit: "sync" | "async"
    nativeInput: "element" | "hidden" | "none"
}
```

The pieces earn their place:

- **Immutable snapshot** lets the engine compute motions and text objects
  without guarding against concurrent mutation.
- **Expected version** catches re-renders and async commits. On `stale`, the
  engine re-snapshots and retries once, then falls back to native keys.
- **Optional `settled`** covers Notion-style pages without making every read
  asynchronous.
- **`nativeKey`** is a fallback channel, not the default edit path.
- **Optional `transaction`** uses the editor's own history when it has one.

### A command from start to finish

```mermaid
sequenceDiagram
    autonumber
    participant R as Router
    participant E as Engine
    participant S as EditorSurface
    participant D as Driver
    participant P as Page editor

    R->>E: d2w
    E->>S: snapshot()
    S->>D: read text, selection, units
    D->>P: DOM or editor API
    P-->>D: state
    D-->>S: Snapshot
    S-->>E: immutable snapshot
    E->>E: compute range
    E->>S: apply(plan, snapshot.version)
    S->>D: apply through best channel
    D->>P: beforeinput / transaction / keys
    P-->>D: applied
    D-->>S: ApplyResult
    S-->>E: applied
    opt async page
        E->>S: await settled
        E->>S: snapshot()
    end
```

The engine never asks which editor it is talking to. It asks for a snapshot
and applies a plan.

### Drivers and profiles

A driver is per substrate, not per product:

| Driver | Substrate | Implementation |
| --- | --- | --- |
| Flat | input/textarea | `value`, `setSelectionRange`, input events |
| DOM | contenteditable | `Selection`, `beforeinput`, `execCommand`, native keys |
| Model | editor APIs | Ace/CM6/Monaco/Quill; one per API |

A profile is per editor or site and is mostly data:

```ts
interface SurfaceProfile {
    channels: { insert: Channel[]; delete: Channel[]; history: HistoryChannel }
    settleMs?: number
    units?(elem: HTMLElement): UnitSpan[] | null
    hooks?: Partial<{
        deleteUnit(surface: EditorSurface, unit: UnitSpan): boolean
        openLine(surface: EditorSurface, before: boolean): boolean
        indentLine(surface: EditorSurface, delta: number): boolean
    }>
}
```

The DOM driver is one implementation; ProseMirror, Quill, Slate and Lexical
differ only in channel order, settle and hooks. Ace and CM6 need real drivers
because they have no DOM editing model. Section 5.6 covers why the DOM core
is not copied per editor.

### Outside the contract

- `getContent` / `setContent` / `getCursor` / `setCursor` are conveniences:
  `getContent` is `snapshot().text`, `setContent` is
  `apply({ from: 0, to: text.length, text })`.
- `getLanguage` is irrelevant to editing.
- Modes, registers, counts and text objects belong to the engine.
- DOM nodes, `Range`s and editor instances never cross the boundary.
- Site selectors and key recipes belong to profiles or `SitePolicy`.

### Structure without leaking the DOM

`lines` and `units` are offset spans, never elements:

- flat and model surfaces split text on `\n`; `units` is absent or one per
  line;
- the DOM surface derives logical lines from block text and marks list items
  or blocks as units;
- the engine uses `units` only for structural operations (`dd`, visual-line,
  paragraphs); everything else is offsets.

`EditPlan.kind` is a hint. `dd` still computes the line range in the engine;
the driver decides whether it becomes a range replacement, a structural block
delete, or the editor's own remove-line command.

### Insert mode, undo and async

- **Insert mode never calls `apply`.** It uses `focus()` and the native input
  target; `nativeKey` exists for commands that need the page's own handler.
- **Undo** uses the surface history channel. One Vim operator is one
  transaction; when a driver cannot group, the profile falls back to the
  editor's native undo or keys.
- **Async commit** is a profile property. `apply` returns `settled` so
  `o`-then-type or put-then-reveal can wait.

### Testing

- `FakeSurface`: an in-memory implementation of the contract. The engine is
  written against it before any real editor.
- **Conformance suite**: the same text, selection, replace, undo, units and
  direction tests run against every driver. "Same interface" is only real if
  every driver passes the same tests.
- The existing sandboxes become the real-world matrix; their `docText`,
  `range`, `placeAt` and `selectRange` globals already resemble this
  contract.

### Package layout and build order

```text
editor-surface/
  src/contract.ts          // Snapshot, EditPlan, capabilities
  src/drivers/flat.ts
  src/drivers/dom.ts
  src/drivers/ace.ts
  src/drivers/cm6.ts
  src/profiles/notion.ts
  src/profiles/prosemirror.ts
  src/realm/bridge.ts      // static page-realm functions, primitives only
  src/testing/fake.ts
  src/testing/conformance.ts
```

Build order: **contract → fake surface → flat driver → DOM driver + profiles
→ model drivers (Ace, then CM6)**. That is the opposite of the staged
migration, which starts with Ace because it is the biggest gap in the
existing product. In a greenfield build the majority of surfaces should prove
the contract first; the model drivers then slot in as additional
implementations.

### Relation to the staged plan

- Section 5.2's `EditorModel` is the model driver slice; `Snapshot` and
  `apply` are the generalisation.
- Section 5.6's primitives and applicators map directly: primitives are the
  contract, applicators are optional hooks over `apply`.
- Section 8.1's package boundary still holds: the contract and model drivers
  are shareable; the flat and DOM drivers, profiles and Vim semantics stay
  here.

## Appendix: evidence

- Current `keyOnly` and site hooks: `src/vim/sites.ts` (`SitePolicy`), the Ace
  policy, `src/vim/motion.ts` (`moveMirrorTo`), `src/vim/edit.ts` (line delete
  through `Ctrl+D`).
- Current capability gaps: `e2e/sandboxes/registry.ts` (Ace `notApplicable`
  and `skip` entries).
- Model interface already spoken by tests: `e2e/sandboxes/README.md`.
- Page-realm dispatch pattern: `pageKeyDispatcher` and `pageInputDispatcher`
  in `src/vim/dom.ts`.
- Upstream API and caveats: `index.ts` and `AbstractEditor.ts` in
  <https://github.com/tridactyl/editor-adapter>; Tridactyl's only consumer is
  `:editor` in `src/excmds.ts`.
- Deferred hidden-textarea work: `docs/ROADMAP.md`, "Deferred or not planned".
