# Matrix coverage plan

Snapshot: 2026-12-11. Status: implemented through Phase 5; the coverage gate
reports `0 bug` and `0 GAP`, including list indentation and the Docs-like
key-only surface. This plan grows the registry-driven sandbox matrix until it
covers every capability the editor layer actually declares, across every
applicable editing surface.

It complements [EDITOR_SANDBOX_PLAN.md](EDITOR_SANDBOX_PLAN.md) (sandbox
harness and editor tiers) and
[e2e/sandboxes/README.md](e2e/sandboxes/README.md) (sandbox contract and
matrix).

## Context

The matrix currently has two parts:

- **Edit matrix** — `x`, `3x`, `r`, `D`, `dd`, `2dd`, `diw`, `ciw`, `yiw`,
  `p`, `u` + redo, visual `d`, mouse selection + `d`.
- **Navigation matrix** — character, line, word and WORD motions, counts,
  line/document bounds, find, paragraphs, brackets, visual motions, `o`,
  and several operator forms.

The registry has seven sandboxes: ProseMirror, Quill, Slate, Lexical,
CodeMirror 6, Ace and Datadog.

Important current limitations:

- There is **no plain `<textarea>` sandbox** and no single-line `<input>`
  sandbox. Ace contains a hidden textarea, but the matrix never drives a
  normal textarea or input.
- Many features are tested by dedicated e2e suites, but those suites use
  one generic rich-text/textarea fixture, not the registry frameworks.
- The matrix has no machine-readable mapping from capabilities to cases.
- `knownFailures` currently mixes “not applicable”, “known bug” and
  “intentionally unsupported”.
- Named/numbered registers (`"a`, `"0`, `"_`, …) are **not implemented**.
  Only the unnamed register and `p`/`P` exist.
- Operator counts are only partially implemented. Simple command counts
  work, but `2dd`/`2dw`/`d2w` are not carried through the operator path.

## Goal

Reach **100% coverage of declared product capabilities**, not 100% of Vim.

Definition:

> Every capability marked `supported` has at least one matrix case for every
> applicable sandbox/input surface, or an explicit, reasoned exclusion.

An exclusion is one of:

- `notApplicable` — the capability cannot exist on that surface (for example,
  line motions on a one-line query bar).
- `unsupported` — the product intentionally does not implement it (for
  example, named registers if they remain out of scope).
- `knownBug` — the capability is declared supported but currently broken;
  this counts against coverage until fixed.

A missing case, an unexplained `xfail`, or an unsupported feature listed as
a permanent `xfail` is a coverage failure.

## Phase 0 — Decisions

Before adding more cases:

1. Decide which Vim features are in scope. Operator counts and named
   registers are the two immediate examples. If they are out of scope, mark
   them `unsupported` and stop testing them. If they are in scope, they are
   product bugs to fix.
2. Decide whether plain `<textarea>` and `<input>` are first-class supported
   surfaces.
3. Decide how Ace’s hidden-textarea limitations are classified:
   `notApplicable` (the surface cannot expose whole-document state) or
   `knownBug` (the product should work around it).
4. Decide whether the matrix needs Chromium/WebKit runs or remains
   Firefox-only.

## Phase 1 — Capability manifest and coverage gate

### 1.1 Capability manifest

Add `e2e/sandboxes/capabilities.ts`:

```ts
export interface Capability {
    id: string
    kind: "edit" | "motion" | "operator" | "visual" | "insert"
        | "search" | "history" | "register" | "site" | "edge"
    command?: string
    keys?: {
        normal?: string[]
        visual?: string[]
        visualline?: string[]
        operator?: string[]
    }
    requires?: (
        | "multiline"
        | "plainText"
        | "singleLine"
        | "brackets"
        | "lists"
        | "iframe"
        | "shadowRoot"
        | "history"
        | "selectionDirection"
        | "wrapping"
    )[]
    status: "supported" | "site-only" | "unsupported"
}
```

The manifest is the single source of truth. It should be derived from
`vimCommands`, `vimCommandMeta`, and the default keymaps, not maintained as a
separate wish list.

### 1.2 Case coverage metadata

Extend `MatrixCase`:

```ts
interface MatrixCase {
    id: string
    covers: string[]       // capability ids
    run: (editor: Sandbox) => Promise<void>
}
```

Add a test that fails when a `supported` capability is not covered by any
active case for an applicable sandbox.

### 1.3 Sandbox capability state

Extend the registry entry:

```ts
interface Sandbox {
    // existing fields…
    capabilities?: {
        notApplicable?: string[]
        knownBugs?: string[]
    }
}
```

`skip`/`knownFailures` should be migrated to this model with reasons.

### 1.4 Coverage report

Print a capability table after the matrix:

```
capability          prosemirror quill slate lexical cm6 ace datadog
edit.x              ok          ok    ok    ok      ok  ok  ok
motion.word         ok          ok    ok    ok      ok  ok  ok
operator.count      bug         bug   bug   bug     bug bug ..
register.named      unsupported …
```

CI fails if a supported capability has a non-explicit gap.

### 1.5 Summary split

Keep the current edit/navigation split, and add groups as they grow:
motion, operator, visual, insert, search, history, registers, site, edge.

## Phase 2 — Add missing input surfaces

Add registry sandboxes:

| Sandbox | Purpose |
| --- | --- |
| `textarea-plain.js` | plain `<textarea>`, `kind: "plain"` |
| `input-single-line.js` | single-line `<input type="text">` |
| `contenteditable-plain.js` | plain contenteditable without a framework |
| Notion-like multi-root | units, `data-block-id`, editable leaves |
| Docs-like key-only surface | iframe/accessibility mirror, `keyOnly` |

The plain textarea/input sandboxes immediately answer the question “is the
matrix testing ordinary fields?”.

## Phase 3 — Port existing feature coverage into the matrix

These capabilities exist and have dedicated suites, but are not exercised
across the sandbox frameworks. Add representative matrix cases:

| Capability | Existing coverage |
| --- | --- |
| Search `/ ? n N * #` | `editor_search.local.test.ts` |
| Indent `>> <<`, visual `> <` | `editor_indent.local.test.ts` |
| Text objects `i(`, `a(`, quotes, backticks, brackets, `ip/ap`, `iW/aW` | several visual/operator suites |
| Visual-line delete/change/yank/put/indent | `editor_visual_line*`, `editor_visual_put` |
| Visual change/yank/put | `editor_visual_*` |
| Find operators `dfx`, `dtx`, `dFx`, `dTx`, `yfx`, `cfx` | `editor_find_operator.local.test.ts` |
| Insert/open-line `i a I A C o O` | `editor_insert_edges`, `editor_open_lines*` |
| Undo/redo, including the real `<C-r>` chord | `editor_native_undo` |
| Page motions | `vim_new_motions` custom bindings |
| Unnamed register round-trips | `editor_yank_*`, `editor_put` |

Do not add named registers until the product declares them supported.

## Phase 4 — Edge cases and scale

Add matrix cases or fixtures for:

- empty document
- one blank line and trailing blank lines
- hard breaks and soft-wrapped lines
- leading/trailing whitespace, tabs, NBSP
- Unicode: combining marks, emoji, RTL
- long lines and many blocks
- `j`/`k` column preservation across blocks
- `w`/`b`/`e` at line boundaries
- `{`/`}` with blank-line paragraphs
- `%` with nested and unmatched brackets
- exact visual selection endpoints and direction
- linewise deletes that must not leave empty blocks
- model-owned asynchronous selection/history

Large-document and scrolling cases belong behind the heavy gate if they need
larger fixtures or slower editors.

## Phase 5 — Enforce 100%

The gate is green only when:

- every `supported` capability is covered for every applicable sandbox;
- every `notApplicable` has a reason;
- every `unsupported` capability is absent from the matrix or explicitly
  labelled;
- every `knownBug` has a tracked issue and counts against coverage;
- the README prints the capability matrix;
- the real production keymaps are exercised (`EDITOR_MAPS` test-only
  bindings are marked as such).

## Keymap fidelity

The matrix currently configures test bindings (`EDITOR_MAPS`) rather than
always using production maps. For example, tests map `R` to redo while the
production chord is `<C-r>`.

Add a fidelity check that:

- derives cases from production maps where possible;
- lists test-only bindings explicitly;
- tests real redo, insert maps and user overrides.

## Acceptance criteria

- A capability manifest exists and is generated/checked against the command
  surface and keymaps.
- A coverage report is printed and a CI gate fails on unexplained gaps.
- Plain textarea and input sandboxes run the matrix.
- Existing feature-suite capabilities have matrix representatives.
- Unsupported features are not permanent `xfail`s.
- The matrix result distinguishes `ok`, `xfail`/`knownBug`, `notApplicable`
  and `unsupported`.
- Documentation explains how to add a capability and a case.

## Immediate next milestone

Phase 1:

1. Add the capability manifest and `covers` metadata.
2. Split `knownFailures` into `notApplicable`/`knownBugs`/`unsupported`.
3. Add `textarea-plain` and `input-single-line` sandboxes.
4. Generate the first coverage report and use it to prioritize the missing
   cases.

## Open questions

- Are operator counts and named registers in scope?
- Is the product Firefox-only for now, or must the matrix cover Chromium and
  WebKit?
- Should Ace mirror limitations be `notApplicable` or `knownBug`?
- Should the heavy editors (TinyMCE, CKEditor) join the capability matrix, or
  stay in a separate heavy suite?
- Does “100%” include every site policy, or only the generic editor
  surfaces?

## Decisions implemented

Phase 0 decisions as implemented by the first coverage-gate iteration:

1. **Operator counts are in scope.** `3x` is count-aware in the command, and
   `2dd`, `d2w` and `2dw` carry a count through operator-pending mode. The
   old count failures for the rich editors are gone. **Named registers remain
   out of scope** and are `unsupported` in the manifest, not a permanent
   xfail.
2. **Plain `<textarea>` and `<input>` are first-class surfaces.**
   `textarea-plain.js` and `input-single-line.js` run the generic matrix. A
   single-line input declares `singleLine`, so line/paragraph/document cases
   are `..` with a reason rather than silent no-ops. A plain contenteditable
   and a Notion-like multi-root page joined them.
3. **Ace's hidden-textarea limitations are `notApplicable` where the surface
   has no whole-document state to read** (paragraphs, linewise/document
   operators, whole-document search, open-line). Those cells carry the
   reason in `registry.ts`; they are not hidden xfails.
4. **The matrix remains Firefox-only.** The product targets Firefox; the
   Chromium/WebKit question stays open until the extension ships there.
5. **The heavy editors stay in a separate heavy suite.** The matrix has a
   `SANDBOX_HEAVY=1` gate for long documents instead of adding TinyMCE or
   CKEditor to the default run.
6. **Tracked bugs were paid down to zero.** ProseMirror's counted/linewise
   selection, `cc` and element-level visual-line range, CodeMirror 6's `cc`,
   and Slate's element-level line change all pass now. The gate asserts
   `report.bugs` is empty as well as `report.gaps`.
7. **List indentation has a list-schema sandbox.** `list-contenteditable.js`
   runs `edit-indent` and `visual-indent`, and its `Tab`/`Shift+Tab` handler
   nests and lifts `<li>` units. Indent is `supported` with
   `requires: ["lists"]`, not a site-only footnote.
8. **The Docs-like key-only surface is in the matrix.** `docs-keyonly.js`
   serves the editable mirror in an accessibility iframe and runs the focused
   `site-keyonly` case (x, D, r, visual-line delete) with a `cases` allow-list;
   every other capability is an explicit `..` for that sandbox.
