# Notion hardening plan

Snapshot: 2026-12-08. Status: proposed; phases 1-2 gated on a measurement
gate.

This is the implementation plan for making Vimceratops reliable on Notion by
adopting the useful parts of Vimtion's approach. It complements
[NEXT_STEPS.md](NEXT_STEPS.md), which remains the general roadmap,
[COMMANDS.md](COMMANDS.md), which is the user-facing command reference, and
[TRIDACTYL_INTERFACE.md](TRIDACTYL_INTERFACE.md), which defines the narrow
Tridactyl host API.

## Why this plan exists

Vimtion and Vimceratops solve different problems:

- **Vimtion** is a purpose-built Notion kernel. It owns a notional line list,
  computes caret positions itself, and defends them against Notion's
  asynchronous DOM with a navigation guard and a typeahead queue.
- **Vimceratops** is a generic Vim engine with a `SitePolicy` seam
  (`src/vim/sites.ts`). It uses the DOM selection as the source of truth and
  delegates cross-block motions to the page's own keys.

Vimtion is much deeper on Notion. Vimceratops has the better architecture.
This plan imports Vimtion's operational patterns, not its structure.

Candidate patterns from Vimtion:

- a typeahead queue for asynchronous edits, **if Phase 0 justifies it**;
- a short-lived caret guard against Notion's relocation of the selection,
  **if Phase 0 justifies it**;
- a `beforeinput` safety net outside insert mode (cheap; do it);
- real-Notion-shaped tests and invariants, scoped to observed failures;
- targeted Notion hooks for surface scoping, nested blocks, toggles, and rich
  linewise clipboard data.

What not to adopt:

- the 5,815-line `vim.ts` reducer;
- a global `window.vim_info`;
- whole-document rescans on every mutation;
- Notion class-name selectors scattered through commands;
- background colours as visual selection state.

## Evidence and gating

On 2026-12-08 the phase 1-3 reproduction scripts were run against a **short**
Notion page and none of the failures reproduced. That is useful evidence, not
a completed test:

- a short page does not virtualise blocks or re-render them around the caret,
  and usually has no tables, code blocks, database rows, or side peek;
- Vimceratops uses the DOM selection as its source of truth and sends the
  page's own arrow keys at block boundaries, so it fights Notion far less
  than Vimtion does;
- the asynchronous windows in Vimceratops are short: `deleteRichSelection` and
  `openLine` yield about one page turn, while Vimtion's block cut waits on
  Notion's clipboard pipeline.

Therefore phases 1 and 2 are **deferred behind Phase 0**, which measures
whether the failures occur on a long, hostile page and with real key repeat.
Phase 3 stays: it is a small, independent safety net.

## Principles

1. **Keep the `SitePolicy` seam.** Site knowledge lives in
   `src/vim/sites.ts`. Commands and the router stay site-agnostic.
2. **Measure before hardening.** Phases 1 and 2 are gated behind the Phase 0
   instrumentation. Do not add a queue or caret guard until a real Notion
   failure is observed, or a new feature makes the async window longer.
3. **Robustness before features.** When a queue or guard is justified, it
   comes before counts, dot-repeat, and link hints.
4. **No new global state.** Extend `src/state.ts` deliberately; do not add a
   second mode object.
5. **Opt-in for Notion risks.** Gate new behaviour behind a policy field or a
   setting so generic editors do not inherit it.
6. **Every phase is shippable.** Each phase ends with a green
   `typecheck`/unit/e2e run and a manual Notion check.

## Candidate gaps

| Gap | Impact | Phase |
| --- | --- | --- |
| Keys typed during an asynchronous `dd`, `o`, `O`, or put race the edit | Lost keys, edits in the wrong block | 1 |
| Notion relocates the caret after navigation | `j`/`k` bounce, table rows skip, code-block entry drifts | 2 |
| A leaked key can type into the document outside insert mode | Data loss over visual-line selections | 3 |
| Notion coverage uses a three-block fixture | Async and re-render races are untested | 4 |
| Operator counts (`3dw`, `d3w`, `3dd`) are missing | Core Vim parity | 5 |
| Dot-repeat is missing | Core Vim parity | 6 |
| Notion units can include the sidebar, comments, or a peek | Commands act on the wrong surface | 7a |
| `dd` on nested blocks is unsafe | Lost children or wrong range | 7b |
| Normal-mode `Enter` cannot toggle or check blocks | Mouse required for common actions | 7c |
| Linewise yank/put loses mentions and formatting | Rich-content loss | 7d |
| No link hints | Keyboard navigation stops at links | 8 |
| Search has no visible matches or match count | Hard to use `/` | 9 |

The first three rows are **unconfirmed on current Vimceratops**. The short-page
attempt did not reproduce them; see [Evidence and gating](#evidence-and-gating).
They stay in this plan as measured hypotheses, not established bugs.

## Milestones

- **A0: Measurement gate.** Phase 0.
- **A1: Cheap safety.** Phase 3.
- **A2: Conditional core hardening.** Phases 1-2 only when Phase 0 finds the
  failure; otherwise defer them until a Notion feature needs them.
- **A3: Tests.** Phase 4, scoped to observed failures and the long-page
  protocol.
- **B: Vim completeness.** Phases 5-6.
- **C: Notion depth.** Phases 7a-7c, then decide on 7d/7e.
- **D: UX.** Phases 8-9.
- **E: Portability.** Phase 10, only if Chrome distribution is a goal.

---

## Phase 0 - Measurement gate

**Goal:** decide, with evidence, whether phases 1 and 2 are needed. This phase
changes no default production behaviour.

**Status:** next. Phase 3 can proceed in parallel because it is independent.

**Files:** `src/router.ts`; `src/content.ts`; optionally
`src/settings.ts`. No new engine modules.

### 0.1 Instrumentation

Add debug-only instrumentation behind the existing `settings.debug` flag:

- `runCommand`: log the command name, whether it returned a promise, and its
  duration with `performance.now()`;
- while a command is in flight, log every trusted keydown, the command it
  arrived under, and the gap since the previous key;
- in observe-only mode, log any `selectionchange` within 400 ms of a command
  with no trusted keydown, pointer press, wheel, or touch since. Do **not**
  restore the caret: this measures the phase 2 trigger, it is not the guard.

Do not ship the logs by default. Keep them behind `settings.debug` or remove
the instrumentation when the phase closes.

### 0.2 Hostile-page protocol

Build one page on `notion.com` with:

- 150+ paragraph blocks, scrolled to the middle so the top is unmounted;
- a simple table with about 20 rows and 3 columns;
- a code block with 10 lines;
- a 3-level nested list;
- a callout, a toggle with children, and a to-do;
- a database with about 20 rows, one row open in side peek;
- one page mention or link.

Use a real keyboard; do not rely on Playwright synthetic keys. Use the page
for a day, then run these focus sessions.

**Phase 1 probes**

- `dd` then `j` at about 40 ms, 20 times.
- `o` then a 10-character word immediately, 20 times.
- Hold `x` for one second; also `x`, 40 ms, `x`.
- `yy` then `p`, and `2yy`/`3yy` then `p`, at about 40 ms.
- Repeat after `u`, after Enter created a block, and after closing the slash
  menu.

**Phase 2 probes**

- Click into a line, then `j` within about 40 ms, 10 times.
- Hold `j`/`k` for two seconds on the long page; watch for backward jumps and
  stalls.
- Table: `j` 20 times, then `k`; one row per press.
- Code block: `j` in, `j` to the last line, `j` out, `k` back in, `k` out.
- Side peek: `j`/`k` in the peek, click the frame, then back to the peek.
- Scroll far, then `j`/`k`; watch for the selection jumping.

### 0.3 Decision gate

| Measurement | Decision |
| --- | --- |
| No keydowns arrive while commands run at 40 ms gaps | Drop Phase 1 for now |
| Keys arrive in flight only for multi-line puts or slow pages | Scope Phase 1 to those commands |
| No stray selection moves after motions | Drop Phase 2 for now |
| Stray moves on tables, code blocks, or side peek | Implement the conservative Phase 2 guard |
| A leaked `beforeinput` occurs | Keep Phase 3 |

Record the result in the evidence log at the bottom of this file. If no
failure is observed, phases 1 and 2 stay documented but unscheduled; the next
work is phase 3, then the observable features in milestones B-D.

**Acceptance:** a written result with command durations and observed stray
moves, produced without changing default behaviour.

---

## Phase 1 - Async typeahead queue

**Goal:** keys typed while a Vim command is still committing are held and
replayed in order against the post-command caret. `ddj`, `o` plus fast typing,
and `dd` followed by `x` must behave as if typed slowly.

**Files:** new `src/busy.ts`; `src/content.ts`; `src/router.ts`.

> **Status: deferred pending Phase 0.** Implement this only if Phase 0 records
> keys arriving while an edit is in flight at realistic typing speeds. It also
> becomes relevant if a later Notion feature (7d/7e) adds multi-step async
> edits. The design below is kept for that case.

### 1.1 Busy state module

Add `src/busy.ts`:

```ts
interface KeyInput {
    key: string
    code?: string
    keyCode?: number
    which?: number
    ctrlKey?: boolean
    altKey?: boolean
    shiftKey?: boolean
    metaKey?: boolean
    repeat?: boolean
}

beginBusy(settleMs?: number): void
endBusy(): void
isBusy(): boolean
deferKey(input: KeyInput): void
clearPending(): void
setBusyFlush(fn: (items: KeyInput[], settleMs: number) => void): void
```

- `MAX_BUSY_MS = 3000` releases a stuck edit so input is never swallowed
  forever.
- `settleMs` is the largest wait requested since input started queuing. Notion
  edit hooks may request 80-120 ms; ordinary commands request 0.
- `clearPending()` runs on `mousedown`, focus moving to another editor, window
  blur, and `compositionstart`.

### 1.2 Parser refactor for replay

In `src/content.ts`:

- split `onKeyDown(event)` into a thin trusted-event wrapper and
  `parseKey(eventLike, trusted: boolean)`;
- make `handleMappedKey` return `Promise<void> | void`, and have `parseKey`
  return it;
- at the top of `onKeyDown`, when `isBusy()`:
  - ignore bare modifiers and IME composition;
  - `preventDefault`, `stopPropagation`, `stopImmediatePropagation`;
  - `deferKey(snapshot(event))` and return;
- add the same busy check to `onKeyPress`;
- keep behaviour identical when not busy.

### 1.3 Command lifecycle

In `src/router.ts`:

- wrap each command execution in `beginBusy()` and `finally endBusy()` around
  `runCommand`;
- synchronous commands release on the next microtask, so ordinary typing is
  unaffected;
- asynchronous site hooks (`siteDeleteLine`, `siteOpenLine`, `putOverUnits`,
  rich paste) keep the queue open until their promise resolves;
- a click or a focus change drops the queue and lets user intent win.

Add a per-command settle hint only if testing shows the promise resolves before
Notion is ready.

### 1.4 Replay loop

Register `setBusyFlush` in `src/content.ts`:

- replay items sequentially; hold the busy state for the replay itself;
- wait about 120 ms after an item that changes mode, otherwise about 10 ms;
- insert-mode replay:
  - printable key: dispatch a synthetic `beforeinput` (`insertText`) and then
    `document.execCommand("insertText", false, key)`;
  - `Backspace`: `document.execCommand("delete")`;
  - `Delete`: `document.execCommand("forwardDelete")`;
  - arrows: `selection.modify("move", ...)`, or `setSelectionRange` on inputs;
  - `Enter`, `Tab`, and modifier chords: re-dispatch a synthetic `keydown` so
    the page's own handler sees it;
- normal-mode replay calls `parseKey(snapshot, false)`;
- if a replayed command starts another async edit, wait for it before the next
  item;
- v1 drops queued clicks instead of replaying them.

### 1.5 Tests

- `tests/busy.test.ts`: nesting, timeout, order, `clearPending`.
- jsdom: an async command resolving after 100 ms; keys typed meanwhile replay
  in order.
- e2e: a fixture block whose Backspace is delayed 150 ms; cover `ddj`,
  `ddo` plus text, and `ddx`.

**Acceptance:** existing unit and e2e suites stay green; the new fixture
passes; manual Notion `ddj`, `o` plus fast typing, and `dd` then `x` behave.

**Risk:** replaying insert text on arbitrary editors. Keep replay paths only
reachable while busy, and check the ProseMirror, Quill, and Slate sandboxes.

---

## Phase 2 - Caret guard for Notion

**Goal:** when Notion moves the caret asynchronously after a Vim navigation,
put it back for a short window unless the user acted.

**Files:** new `src/caret-guard.ts`; `src/vim/sites.ts`; `src/router.ts`;
`src/content.ts`.

> **Status: deferred pending Phase 0.** Implement this only if Phase 0 records
> a stray selection move after a motion. Start with the conservative version:
> arm only after caret-only line motions, compare element identity first, and
> add exact-offset restoration only if a reproduction requires it.

### 2.1 Policy field and module

- Add `caretGuardMs?: number` to `SitePolicy`; set `notion: 400`.
- `armGuard(editor)` clones the current collapsed range and stores
  `{ editor, range, blockId, at }`, resolving `data-block-id` at arm time.
- `clearGuard()`, `isGuardArmed()`, `reassertCaret()`.
- One `selectionchange` listener at boot; it acts only when guarded and the
  mode is `normal`.

### 2.2 Integration

After a successful, non-editing command in normal mode, arm the guard when the
policy has a window. Do not arm for `delete*`, `change*`, `put*`, `open_*`,
`undo`, `redo`, operator apply, visual commands, or any command that returned a
promise. Clear the guard instead: the page's own caret is authoritative there.

Improvement over Vimtion: cancel the guard on any trusted keydown,
`beforeinput`, `compositionstart`, `mousedown`, `wheel`/`touchmove`, and at
`beginBusy()`. This avoids fighting pass-through navigation keys and IME.

### 2.3 Tests

- jsdom with fake timers: arm, move the selection asynchronously, assert the
  restore; a mousedown cancels; a detached node clears.
- e2e async fixture that moves the caret 20 ms after each line move: `j` stays
  on the intended block; a wheel scroll cancels the guard.
- Manual Notion: table `j`/`k`, code-block entry, side peek.

**Acceptance:** no visual or insert regressions; the async fixture passes.

---

## Phase 3 - `beforeinput` safety net

**Goal:** a key that escapes the keydown path cannot type into the document
outside insert mode.

**Status: recommended now.** This is cheap, independent of phases 1-2, and
can be done before or alongside Phase 0.

**Files:** `src/content.ts`; unit tests.

- Add a capture `beforeinput` listener.
- Block only when the event is trusted, the layer is active, the mode is not
  `insert`, `inputType === "insertText"`, and the target is inside the current
  editor.
- Leave `insertCompositionText` and paste alone.
- Tests: normal mode blocks; insert mode does not; composition does not.

**Acceptance:** typed characters cannot enter the document in normal, visual,
or operator mode.

---

## Phase 4 - Notion-shaped tests and invariants

**Goal:** turn the Phase 0 protocol and any observed failure into offline
coverage, and provide an optional real-Notion smoke path.

**Status: re-scoped.** This phase no longer assumes the phase 1/2 failures
exist. Start with the Phase 0 result. Build the async fixture only for a
failure that is observed, or when a later Notion feature (7d/7e) adds
multi-step async work.

**Files:** `e2e/notion_async_fixture.ts` (new) or an extension of
`e2e/editor_fixture.ts`; new local e2e specs; `e2e/utils.ts`.

### 4.0 Observed-failure coverage

If Phase 0 finds a failure, add one focused spec per failure before building a
broad fixture. If Phase 0 finds nothing, add only the long-page checklist and
the invariant helper; do not simulate races that have not occurred.

### 4.1 Async/block fixture (conditional)

Build this when a real async race is observed, or when phase 7d/7e adds
multi-step Notion operations. A Notion-shaped page with:

- `[data-block-id]` blocks with `[contenteditable]` leaves;
- nested lists, a code block, empty blocks, and a page-title wrapper;
- Backspace and Enter handled asynchronously (100-150 ms);
- leaf replacement on a markdown-shortcut conversion;
- optional asynchronous caret relocation after line moves;
- a peek-like second surface and a sidebar-like editable for exclusion tests.

### 4.2 Invariant helper

Port the spirit of Vimtion's `test/cursor-invariant.ts`:

- after each key, assert the badge mode, `data-vimceratops-field-mode`, the
  active editor, and the selected block/line agree;
- keep a small `recentKeys` ring buffer for failures;
- use it in the new specs.

### 4.3 Optional real-Notion suite

- Add `e2e/notion.local.test.ts`, skipped unless `NOTION_E2E=1` and a Firefox
  profile path are provided.
- Cases: `ddj`, `o` plus text, `j`/`k` across blocks and a table, `V...d`
  range identity, undo/redo caret, `dd` on a nested bullet.
- Document a manual checklist in this file and in `NEXT_STEPS.md` for
  environments without a test workspace.

**Acceptance:** Phase 0's long-page protocol is recorded; any observed failure
has a focused spec; the optional real-Notion suite is documented and skipped
in CI.

---

## Phase 5 - Operator counts

**Goal:** `3dw`, `d3w`, `3dd`, `c2w`, `2yy` behave like Vim.

**Files:** `src/content.ts`; `src/vim/commands.ts`; `src/vim/operator.ts`;
unit and e2e tests.

### Parser

- `handleCount()` currently ignores the operator mode. Allow digits while
  `state.mode === "operator"`.
- Keep the count when `operator_start` matches and pass it into the command.
- Add `CommandMeta.countArg?: boolean`; in `runCommand`, append the count to
  the function arguments for `operator_start` and `operator_apply`.
- `3dd`: the count is captured before `d` and stored in operator state; the
  second `d` applies it.
- `d3w`: the count is typed in operator mode and passed to `operator_apply`.

### Operator

- `pending` gains `count: number`.
- `operator_start(e, operator, count = 1)` stores it.
- `operator_apply(e, motion, count = pending.count)`:
  - `motion === "line"`: select `count` lines through the visual-line path
    (`visual_line_start` plus `count - 1` times `visual_line_next`), then
    delete/change/yank;
  - charwise motions: extend the selection with the same selector `count`
    times before `applyOperatorSelection`;
  - keep the existing `cw` change-word semantics and repeat it;
  - clamp at document edges and cancel when the motion does not move.

### Tests

- Unit and e2e: `3w`, `d3w`, `3dw`, `2dd`, `3dd`, `c2w`, `2yy`, count at line
  end, count across blocks.
- The badge suffix shows the count while typing and during operator pending.

**Acceptance:** results match Vim on flat text; count 1 is unchanged; the
router still repeats simple commands such as `3x`.

---

## Phase 6 - Dot-repeat

**Goal:** `.` repeats the last change, including insert text. Async edits are
covered only if Phase 1 is active.

**Files:** new `src/dot-repeat.ts`; `src/keymaps.ts`; `src/content.ts`.

- Capture-phase `keydown` recorder before the parser.
- Record from a change-start token (`x X s S C D d c o O i a I A p P ~ J > <`,
  with count prefix) until the mode is `normal`, no operator is pending, and
  the layer is not busy.
- Do not record keys typed in Notion's own fields; use the editor target and
  document scope.
- Handle `.` specially: it is a command in normal mode for a non-text change,
  but literal insert text after `i`/`a`/`o`/`c`.
- Add `.: "vim.repeat_last_change"` to `normalMaps` so users can remap it.
- `repeat_last_change` replays the recorded snapshots. If Phase 1 is active,
  route them through its queue; if Phase 1 stays deferred, replay
  synchronously and defer dot-repeat after `o`/`O` until the queue exists.
- Tests: `x`, `dw`, `cw` plus text and Escape, `dd`, `3x`, `A` plus text; no
  recording in the sidebar, comments, or database cells.

**Acceptance:** `.` reproduces the last change on flat and Notion fixtures.

---

## Phase 7 - Notion adapter depth

### 7a Surface and unit scoping

**Goal:** commands act on the page the user is working in, not the sidebar, a
comment box, a database cell, or the other half of a split view.

**Files:** `src/vim/sites.ts`; possibly a `surface` hook in `SitePolicy`;
`src/vim/visual.ts`.

- Prefer the surface containing the caret; if an open
  `.notion-peek-renderer` has lines, use it; otherwise `.notion-frame`.
- Exclude `.notion-sidebar-container`, `[role="dialog"]`,
  `.notion-overlay-container` (unless it is the peek),
  `.notion-collection_view-block` cells, `[class*="discussion"]`,
  `.notion-agent-writer-ui`, and `.notion-topbar`.
- Adopt the surface on focus/click.
- Visual-line: store the anchor/focus block ids and re-resolve after a
  mutation; if either is gone, cancel the selection instead of acting on a
  shifted range.
- Tests: a two-surface fixture, a peek plus frame, a sidebar editable, and a
  visual range after a block is inserted above.

### 7b Nested-block `dd`

**Goal:** deleting a nested list item keeps its children and never removes the
wrong range.

- Add a nested-list fixture.
- Decide the desired semantics (Vimtion keeps children) and make
  `notionDeleteLine` use Notion's own delete path instead of clearing and
  pressing Backspace blindly.
- Tests: `dd` on a nested bullet, on a parent with children, and on a callout.

### 7c Normal-mode `Enter` for toggles and to-dos

**Goal:** `Enter` opens/closes a toggle and checks a to-do without the mouse.

- Add `SitePolicy.enter?(e): boolean | Promise<boolean>`.
- Map `Enter: "vim.site_enter"` in `normalMaps`; the command calls the hook.
- Notion: detect a to-do and click its checkbox; detect a toggle block or
  toggle heading and click its triangle; keep the caret on the line.
- Other sites return false; Enter remains swallowed as today.
- Tests: a fixture with a checkbox and a toggle; the caret is unchanged after
  activation.

### 7d Rich linewise yank and put (spike first)

**Goal:** `yy` plus `p` keeps mentions, links, and formatting.

This is the most Notion-version-sensitive piece. Spike it before committing to
the design.

- Follow Vimtion's `core/clipboard.ts`:
  - listen to `copy` and `cut` and keep `text/plain`, `text/html`, and
    `text/_notion-*` types;
  - linewise yank collects one payload per block and merges
    `text/_notion-blocks-v3-production`;
  - put dispatches a `ClipboardEvent("paste")` with the payload.
- Add `SitePolicy.richYank?` and `richPut?`; keep the plain `execCommand` path
  as a fallback.
- Only do this if rich-content loss is a real pain point.

### 7e Database rows, side peek, sidebar, page links

Each is a separate mini-mode with its own keymap, built on the `SitePolicy`
seam:

- row units and a row cursor, `Enter`/`Shift+Enter`;
- peek switching (`Ctrl+h`/`Ctrl+l`) and `gq`;
- sidebar navigation;
- page-link selection.

Start these after Phase 0 and Phase 3, and after the core Vim features in
milestone B. Revisit phases 1-2 when these features add multi-step async
Notion work.

---

## Phase 8 - Link hints (`gl`)

**Goal:** Vimium-style hints over links and controls, without the mouse.

- Add a `hint` mode to `state.Mode` and a hint keymap.
- New `src/link-hints.ts`:
  - collect visible, non-covered `a[href]`, buttons, and `[role="button"]`;
  - generate unique labels from a configurable alphabet;
  - render overlays in an absolutely positioned container, never mutating the
    editor DOM;
  - filter by typed prefix and highlight matched characters;
  - activate with `.click()` plus pointer/mouse events for Notion controls;
  - `Escape` and Backspace cancel; an invalid prefix resets.
- Add settings for the hint key and alphabet; default `gl` so `f` stays
  find-char.
- If the Tridactyl host API from
  [`TRIDACTYL_INTERFACE.md`](TRIDACTYL_INTERFACE.md) is available, `f` in
  visual/visual-line mode can call Tridactyl's hint mode instead; this guest
  hint mode remains the self-contained fallback and the default for `gl`.
- Tests: label generation, filtering, link click, button click, Escape, and
  hidden elements.

---

## Phase 9 - Vim polish

- **Search highlighting:** use the CSS Custom Highlight API
  (`::highlight()`) for all matches plus the current one; show `[2/5]` in the
  badge; `Esc` clears. Never wrap ranges in the editor DOM.
- **Clipboard read for `p`/`P`:** add the `clipboardRead` permission and a
  privacy note; prefer the typed register and fall back to
  `navigator.clipboard.readText()`. Serialise the async read with a small
  helper, or the Phase 1 queue when it exists.
- **IME, CJK, and graphemes:** test `isComposing` and keyCode 229,
  `Intl.Segmenter` for emoji and CJK word motions, and ensure the caret guard
  and replay never split surrogate pairs.
- **`gv`:** reselect the last visual range once visual range identity exists.

---

## Phase 10 - Chromium portability (optional)

Only if Chrome distribution is a goal.

- Add `src/platform.ts` for `openOrClosedShadowRoot` vs `shadowRoot`, `browser`
  vs `chrome`, page-realm synthetic-key dispatch, and MV2 vs MV3 background
  differences.
- Split the manifest and packaging.

---

## Test matrix

| Phase | Unit | e2e fixture | Real Notion (manual/optional) |
| --- | --- | --- | --- |
| 0 | timing/log helper (optional) | none | long-page protocol |
| 1 (conditional) | busy state, replay order | delayed Backspace/Enter | `ddj`, `o` + type, `ddx` |
| 2 (conditional) | guard arm/restore/cancel | async caret relocation | table `j`/`k`, code block, peek |
| 3 | beforeinput modes | leaked-key scenario | type over visual-line selection |
| 4 | invariant helper | full Notion-shaped page (only if observed) | optional `NOTION_E2E` suite |
| 5 | operator counts | counts across blocks | `3dw`, `3dd`, `c2w` |
| 6 | recorder lifecycle | change replay | `.` after `cw`, `dd`, `A` |
| 7a | surface selection | frame/peek/sidebar | split view |
| 7b | nested dd | nested list | nested bullet |
| 7c | enter hook | toggle/to-do markup | toggle and to-do |
| 7d | clipboard payload | paste event | mention and link round trip |

## Manual Notion checklist

Use the long, hostile page from Phase 0; a short page cannot exercise these
paths. Run the Phase 0 protocol before deciding on phases 1-2, then run this
checklist after each milestone:

- `ddj`, `dd` then `x`, `o` plus fast typing.
- `j`/`k` through paragraphs, a table, a code block, and an empty block.
- `Vj`/`Vk` then `d`/`y`, with a database above the selection.
- `u`, `Ctrl-r`, `p`, `P`, and `yyp` around a callout and a mention.
- Open and close a side peek; run `Ctrl+h`/`Ctrl+l` if implemented.
- Type in the sidebar rename box, a comment, and a database cell; confirm Vim
  commands do not run there.
- `/` search with a match count; `n`/`N`; `Esc` clears.
- `Enter` on a toggle and on a to-do.

## Open decisions

1. **Real Notion tests:** do we have a test workspace/profile for the optional
   suite, or does Phase 4 stay synthetic plus a manual checklist?
2. **Enter mapping:** should normal-mode `Enter` become `site_enter` globally
   (a no-op off Notion), or only in the Notion map to avoid surprising generic
   editor users?
3. **Rich clipboard:** is preserving mentions and formatting required for
   daily use, or can 7d wait?
4. **Phase 7e order:** database rows, side peek, sidebar, or page links first?
5. **Phase 1-2 outcome:** after Phase 0, do we schedule them, scope them to
   specific commands, or leave them deferred until 7d/7e?

## Evidence log

- 2026-12-08: short-page variants of the Phase 0 probes were run on a Notion
  page; none of the phase 1-3 failures reproduced. Added Phase 0 and deferred
  phases 1-2 behind its measurement gate. Phase 3 kept as cheap insurance.

## Verification commands

```sh
npm run typecheck
npm test
npm run test:e2e
npm run e2e
npm run lint
```

After an e2e run, check for leaked test browsers:

```sh
pgrep -af '^/home/matthias/.cache/selenium/geckodriver/'
pgrep -af '^/usr/lib/firefox/firefox --marionette --headless'
```

## Status

- [ ] Phase 0 - Measurement gate (next)
- [ ] Phase 1 - Async typeahead queue (deferred pending Phase 0)
- [ ] Phase 2 - Caret guard for Notion (deferred pending Phase 0)
- [ ] Phase 3 - `beforeinput` safety net (recommended now)
- [ ] Phase 4 - Notion-shaped tests and invariants (re-scoped to observed failures)
- [ ] Phase 5 - Operator counts
- [ ] Phase 6 - Dot-repeat
- [ ] Phase 7a - Surface and unit scoping
- [ ] Phase 7b - Nested-block `dd`
- [ ] Phase 7c - Normal-mode `Enter`
- [ ] Phase 7d - Rich linewise yank/put (decision pending)
- [ ] Phase 7e - Database rows, side peek, sidebar, page links (decision pending)
- [ ] Phase 8 - Link hints
- [ ] Phase 9 - Search highlighting, clipboard read, IME/grapheme audit
- [ ] Phase 10 - Chromium portability (optional)
