/**
 * Synthetic key and write dispatch for contenteditable editors: the
 * page-realm key/beforeinput dispatchers, the mutation-observed settle
 * signal, the rich delete cascade and the sync-or-promise register wrapper.
 *
 * This module is deliberately independent of the block model. It takes DOM
 * nodes and ranges the caller already computed, so the write channels can be
 * tested and changed without touching the read path.
 */
import type { Register } from "../../state"

export interface SyntheticKey {
    key: string
    code?: string
    keyCode?: number
    which?: number
    ctrlKey?: boolean
    altKey?: boolean
    shiftKey?: boolean
    metaKey?: boolean
    /** Override the keypress decision: printables send one by default. */
    keypress?: boolean
    /** Send a single event type instead of the full keydown/keyup pair. */
    kind?: "keydown" | "keypress" | "keyup"
}

const namedKeyCodes: Record<string, number> = {
    Backspace: 8,
    Tab: 9,
    Enter: 13,
    Escape: 27,
    " ": 32,
    PageUp: 33,
    PageDown: 34,
    End: 35,
    Home: 36,
    ArrowLeft: 37,
    ArrowUp: 38,
    ArrowRight: 39,
    ArrowDown: 40,
    Delete: 46,
}

const namedKeyCodesOnMac: Record<string, number> = {
    Home: 37,
    End: 39,
}

function legacyKeyCode(key: string): number | undefined {
    if (namedKeyCodes[key] !== undefined) {
        // Docs' accessibility surface expects the legacy Home/End codes on
        // macOS; the Vim-For-Docs recipe swaps them for the arrow codes.
        return /Mac|iPod|iPhone|iPad/.test(navigator.platform)
            ? namedKeyCodesOnMac[key] ?? namedKeyCodes[key]
            : namedKeyCodes[key]
    }
    return key.length === 1 ? key.toUpperCase().charCodeAt(0) : undefined
}

function keyCodeName(key: string): string {
    if (key.length !== 1) return key
    if (/[a-z]/i.test(key)) return "Key" + key.toUpperCase()
    if (/[0-9]/.test(key)) return "Digit" + key
    if (key === " ") return "Space"
    return key
}

/** Pick the element a synthetic key belongs to. The focused element wins,
 * as it does for a real key; hidden editors whose document lost focus get
 * it back first, because their handlers gate on document focus. */
function syntheticKeyTarget(
    e: HTMLElement,
    override?: HTMLElement,
): HTMLElement {
    if (override) return override
    const focus = e.ownerDocument.activeElement as HTMLElement | null
    if (focus && (focus === e || e.contains(focus))) return focus
    // A multi-root editor can keep activeElement on an outer wrapper that
    // is an ancestor of this host. Target the editable leaf holding the
    // selection instead of focusing/dispatching through the wrapper.
    const selection = e.ownerDocument.getSelection()
    const node = selection?.focusNode
    const element = node?.nodeType === Node.ELEMENT_NODE
        ? node as HTMLElement
        : node?.parentElement
    const selected = element?.closest<HTMLElement>('[contenteditable="true"]')
    if (selected && (selected === e || e.contains(selected))) return selected
    if (e.isContentEditable && typeof e.focus === "function") e.focus()
    return e
}

type PageKeyDispatcher = (
    target: HTMLElement,
    type: string,
    init: Record<string, unknown>,
    keyCode: number | undefined,
    which: number | undefined,
) => boolean

type PageInputDispatcher = (target: HTMLElement, text: string) => boolean

const pageKeyDispatchers = new WeakMap<object, PageKeyDispatcher>()

/** A key dispatcher compiled in the page's realm. A function created in the
 * content realm is invisible to page listeners as far as its own keyCode and
 * view properties are concerned; Vim-For-Docs's working Docs channel relies
 * on page-realm events (see doc/editor-adapters/site-spikes.md §2f). */
function pageKeyDispatcher(
    win: Window & typeof globalThis,
): PageKeyDispatcher | null {
    const scope = (win as any).wrappedJSObject ?? win
    const cached = pageKeyDispatchers.get(scope)
    if (cached) return cached
    const evalInPage = scope.eval
    if (typeof evalInPage !== "function") return null
    try {
        const dispatcher = evalInPage(`(function (target, type, init, keyCode, which) {
            init.view = window
            const event = new KeyboardEvent(type, init)
            try {
                Object.defineProperties(event, {
                    keyCode: { get: function () { return keyCode } },
                    which: { get: function () { return which } },
                })
            } catch (e) {}
            target.dispatchEvent(event)
            return event.defaultPrevented
        })`)
        if (typeof dispatcher !== "function") return null
        pageKeyDispatchers.set(scope, dispatcher)
        return dispatcher
    } catch (_) {
        return null
    }
}

const pageInputDispatchers = new WeakMap<object, PageInputDispatcher>()

function pageInputDispatcher(
    win: Window & typeof globalThis,
): PageInputDispatcher | null {
    const scope = (win as any).wrappedJSObject ?? win
    const cached = pageInputDispatchers.get(scope)
    if (cached) return cached
    const evalInPage = scope.eval
    if (typeof evalInPage !== "function") return null
    try {
        const dispatcher = evalInPage(`(function (target, text) {
            const dataTransfer = new DataTransfer()
            dataTransfer.setData("text/plain", text)
            const event = new InputEvent("beforeinput", {
                inputType: "insertReplacementText",
                data: text,
                dataTransfer: dataTransfer,
                bubbles: true,
                cancelable: true,
                composed: true,
            })
            target.dispatchEvent(event)
            return event.defaultPrevented
        })`)
        if (typeof dispatcher !== "function") return null
        pageInputDispatchers.set(scope, dispatcher)
        return dispatcher
    } catch (_) {
        return null
    }
}

function dispatchKeyLike(
    win: Window & typeof globalThis,
    target: HTMLElement,
    type: string,
    spec: SyntheticKey,
    keyCode: number | undefined,
    which: number | undefined,
): boolean {
    const dispatcher = pageKeyDispatcher(win)
    if (dispatcher) {
        try {
            return dispatcher(target, type, {
                key: spec.key,
                code: spec.code ?? keyCodeName(spec.key),
                bubbles: true,
                cancelable: true,
                composed: true,
                ctrlKey: !!spec.ctrlKey,
                altKey: !!spec.altKey,
                shiftKey: !!spec.shiftKey,
                metaKey: !!spec.metaKey,
            }, keyCode, which)
        } catch (_) {
            // Fall through to the content-realm construction.
        }
    }
    return !target.dispatchEvent(
        syntheticKeyEvent(win, type, spec, keyCode, which),
    )
}

function syntheticKeyEvent(
    win: Window & typeof globalThis,
    type: string,
    spec: SyntheticKey,
    keyCode: number | undefined,
    which: number | undefined,
): Event {
    // The content script's own constructor, as Vim-For-Docs uses: a
    // page-realm constructor reached through the Xray wrapper loses the
    // legacy code patch and the page's view identity.
    const KeyboardEventCtor = typeof KeyboardEvent !== "undefined"
        ? KeyboardEvent
        : win.KeyboardEvent
    const event = new KeyboardEventCtor(type, {
        key: spec.key,
        code: spec.code ?? keyCodeName(spec.key),
        keyCode,
        which,
        bubbles: true,
        cancelable: true,
        composed: true,
        view: win,
        ctrlKey: !!spec.ctrlKey,
        altKey: !!spec.altKey,
        shiftKey: !!spec.shiftKey,
        metaKey: !!spec.metaKey,
    })
    // Firefox ignores keyCode/which in the init dict and exposes them as
    // getter-only prototype properties. Vim-For-Docs's Apache-2.0 recipe
    // shadows them with own accessors; a failure here leaves the event
    // constructible, just without legacy codes.
    try {
        Object.defineProperties(event, {
            keyCode: { get: () => keyCode },
            which: { get: () => which },
        })
    } catch (_) {}
    return event
}

function modifierNames(spec: SyntheticKey): string[] {
    const names: string[] = []
    if (spec.ctrlKey) names.push("Control")
    if (spec.altKey) names.push("Alt")
    if (spec.metaKey) names.push("Meta")
    if (spec.shiftKey) names.push("Shift")
    return names
}

/** Dispatch a keydown/keyup pair, plus keypress for printables, with the
 * legacy keyCode/which fields, the page's own realm and `view`, modifier
 * keydowns, and focus discipline for hidden editors. Returns whether the
 * page canceled the main keydown, exactly as before; callers that can read
 * the page's effect should still verify it. */
/** The browser's own history chords. Pages with a model history (Quill,
 * Slate, ProseMirror) bind these keys; a plain contenteditable has no
 * handler, so the caller falls back to the native editing command. */
function historyChords(
    operation: "undo" | "redo",
): SyntheticKey[] {
    const mac = /Mac|iPhone|iPad|iPod/.test(
        typeof navigator === "undefined" ? "" : navigator.platform,
    )
    const mod = mac ? { metaKey: true } : { ctrlKey: true }
    if (operation === "undo") return [{ key: "z", ...mod }]
    // Ctrl+Shift+Z is the common web redo; Ctrl+Y is the Windows/Jira one.
    return [
        { key: "z", shiftKey: true, ...mod },
        { key: "y", ...mod },
    ]
}

/** Give a model-owned history the chord it already handles. Returns whether
 * the page took the key: a framework that owns history cancels it, while a
 * plain contenteditable leaves both the event and its DOM alone. */
export function dispatchHistoryKey(
    e: HTMLElement,
    operation: "undo" | "redo",
): boolean {
    const html = e.innerHTML
    for (const chord of historyChords(operation)) {
        if (dispatchSyntheticKey(e, chord)) return true
        if (e.innerHTML !== html) return true
    }
    return false
}

/** Give the page its own Tab/Shift-Tab at the caret when the caret is in a
 * list item. Outside lists, or for a page that ignores the key, decline:
 * inserting tab characters into rich text would be wrong. */
export function dispatchListIndentKey(e: HTMLElement, shift: boolean): boolean {
    const selection = e.ownerDocument.getSelection()
    if (!selection?.focusNode || !e.contains(selection.focusNode)) return false
    // Resolve the list item from the caret's DOM point, not the block model:
    // a line that already has a nested list is no longer a leaf block, but
    // the page still needs its own Tab at that caret.
    const focus = selection.focusNode
    const element = focus.nodeType === Node.ELEMENT_NODE
        ? focus as Element
        : focus.parentElement
    const item = element?.closest("li")
    if (!item || item === e || !e.contains(item)) return false
    const html = e.innerHTML
    const consumed = dispatchSyntheticKey(e, "Tab", shift)
    return consumed || e.innerHTML !== html
}

export function dispatchSyntheticKey(
    e: HTMLElement,
    key: string | SyntheticKey,
    shift = false,
    targetOverride?: HTMLElement,
): boolean {
    const spec: SyntheticKey = typeof key === "string"
        ? { key, shiftKey: shift }
        : { ...key }
    const win = e.ownerDocument.defaultView
    if (!win?.KeyboardEvent) return false
    const target = syntheticKeyTarget(e, targetOverride)
    notifySelectionChange(e)
    const keyCode = spec.keyCode ?? legacyKeyCode(spec.key)
    const which = spec.which ?? keyCode
    const modifiers = modifierNames(spec)
    const modifierSpec = (key: string): SyntheticKey => ({ key })
    if (spec.kind) {
        return dispatchKeyLike(win, target, spec.kind, spec, keyCode, which)
    }
    for (const name of modifiers)
        dispatchKeyLike(win, target, "keydown", modifierSpec(name), undefined, undefined)
    // A canceling handler, such as Jira's editor, has taken responsibility for
    // the edit. Otherwise the page ignored it and the native path remains.
    const consumed = dispatchKeyLike(win, target, "keydown", spec, keyCode, which)
    const printable = spec.key.length === 1 &&
        !spec.ctrlKey && !spec.altKey && !spec.metaKey
    if (spec.keypress ?? printable)
        dispatchKeyLike(win, target, "keypress", spec, keyCode, which)
    dispatchKeyLike(win, target, "keyup", spec, keyCode, which)
    for (const name of modifiers.slice().reverse())
        dispatchKeyLike(win, target, "keyup", modifierSpec(name), undefined, undefined)
    return consumed
}

/** Tell the page's own selection listener that the DOM selection changed.
 *
 * Programmatic selection writes queue a native `selectionchange` event, but
 * model-owned editors such as ProseMirror can read their state selection
 * before that task runs. Dispatching the notification synchronously before a
 * synthetic key or beforeinput event keeps their model selection aligned with
 * the range the Vim command just rendered. */
function notifySelectionChange(e: HTMLElement): void {
    const doc = e.ownerDocument
    const EventCtor = doc.defaultView?.Event ??
        (typeof Event !== "undefined" ? Event : null)
    if (!doc || !EventCtor) return
    try {
        doc.dispatchEvent(new EventCtor("selectionchange"))
    } catch (_) {
        // An exotic document can reject synthetic events; the native
        // selectionchange task still follows.
    }
}

/** Ask pages that only follow the Level 2 `beforeinput` event, such as
 * Slate, to delete the current selection themselves. Synthetic keyboard
 * events never perform the browser's default action, so Slate never sees
 * the Backspace that a real key press would produce. */
export function dispatchSyntheticBeforeInput(
    e: HTMLElement,
    inputType = "deleteContentBackward",
): boolean {
    const InputEventCtor = e.ownerDocument.defaultView?.InputEvent
    if (!InputEventCtor) return false
    const target = syntheticKeyTarget(e)
    notifySelectionChange(e)
    const event = new InputEventCtor("beforeinput", {
        inputType,
        bubbles: true,
        cancelable: true,
        composed: true,
    })
    target.dispatchEvent(event)
    return event.defaultPrevented
}

/** Insert text through the accessibility input path used by editors such
 * as Google Docs and Slate: a real DataTransfer on an `insertReplacementText`
 * beforeinput, after focusing the mirror and letting it settle. Adapted
 * from Vim-For-Docs (Apache-2.0). Returns whether the page took the edit
 * or changed the editor DOM. */
export async function dispatchSyntheticInsert(
    e: HTMLElement,
    text: string,
    targetOverride?: HTMLElement,
): Promise<boolean> {
    const win = e.ownerDocument.defaultView
    const InputEventCtor = typeof InputEvent !== "undefined"
        ? InputEvent
        : win?.InputEvent
    if (!InputEventCtor) return false
    const target = syntheticKeyTarget(e, targetOverride)
    const html = e.innerHTML
    const pageDispatcher = pageInputDispatcher(win)
    if (pageDispatcher) {
        try {
            const prevented = pageDispatcher(target, text)
            // Docs applies the insert asynchronously.
            await new Promise<void>(resolve => setTimeout(resolve, 0))
            return prevented || e.innerHTML !== html
        } catch (_) {
            // Fall through to the content-realm construction.
        }
    }
    let event: InputEvent
    try {
        const DataTransferCtor = typeof DataTransfer !== "undefined"
            ? DataTransfer
            : win.DataTransfer
        const dataTransfer = DataTransferCtor ? new DataTransferCtor() : undefined
        dataTransfer?.setData("text/plain", text)
        event = new InputEventCtor("beforeinput", {
            inputType: "insertReplacementText",
            data: text,
            dataTransfer,
            bubbles: true,
            cancelable: true,
            composed: true,
        })
    } catch (_) {
        // Event construction failed before any edit could have happened;
        // callers may fall back to their own insertion path.
        return false
    }
    target.dispatchEvent(event)
    // Docs applies the insert asynchronously.
    await new Promise<void>(resolve => setTimeout(resolve, 0))
    return event.defaultPrevented || e.innerHTML !== html
}

/**
 * The async-commit settle signal: resolve on the editor's first mutation
 * after an edit, or at the settle deadline, whichever comes first.
 *
 * This is the instrument the parked Notion outcomes wanted (D1): a uniform
 * "the page has committed" trigger for a future typeahead queue and caret
 * guard. Its value beyond parity is unmeasurable until Notion resumes, so
 * parity with the fixed-window `innerHTML` polling it replaces is the bar -
 * a faster exit is expected, not claimed.
 *
 * The wait is a signal; the verdict stays a state check. Callers keep their
 * existing `e.innerHTML !== html` (or equivalent) result after this promise
 * settles. That is deliberate: timing changes, verdicts do not.
 *
 * Observation is scoped to the editor: `childList`, `characterData` and
 * `subtree`, plus `attributes` because a descendant attribute change is
 * visible through `innerHTML` exactly as a child or text change is. The
 * host's own attributes are not: `e.innerHTML` never serialises them, so a
 * batch that only decorates the root is ignored. A spurious mutation ends
 * the wait exactly as a spurious `innerHTML` difference ended the polling
 * loop - the same failure mode, with a faster exit.
 *
 * Recorded divergence: a mutation that reverts the DOM fires the signal now,
 * where polling would have kept waiting for a difference that survived. The
 * signal is right that the page's handler ran (which is what D1's queue
 * needs), so this is kept rather than special-cased; waiting for a stable
 * state would reintroduce the fixed window this replaces.
 *
 * `settleMs === 0` never arms an observer: synchronous pages keep their own
 * page-turn checks (see `waitForEdit`). `settleMs` remains the budget from
 * `siteSettleMs`, so the worst case waits exactly as long as before.
 */
export function waitForEditorChange(
    e: HTMLElement,
    html: string,
    settleMs: number,
): Promise<void> {
    return new Promise<void>(resolve => {
        if (settleMs <= 0 || e.innerHTML !== html) {
            resolve()
            return
        }
        const Observer = typeof MutationObserver !== "undefined"
            ? MutationObserver
            : e.ownerDocument.defaultView?.MutationObserver
        let finished = false
        let observer: MutationObserver | null = null
        let timer: ReturnType<typeof setTimeout> | null = null
        const finish = () => {
            if (finished) return
            finished = true
            observer?.disconnect()
            if (timer !== null) clearTimeout(timer)
            resolve()
        }
        if (!Observer) {
            // No observer in this realm: fall back to the timeout guard and
            // let the caller's state check decide, exactly as polling did.
            timer = setTimeout(finish, settleMs)
            return
        }
        observer = new Observer(records => {
            // `e.innerHTML` serialises descendants, not the host's own
            // attributes: a root-only decoration is not a page commit.
            if (records.every(record =>
                record.type === "attributes" && record.target === e)) return
            finish()
        })
        try {
            observer.observe(e, {
                childList: true,
                characterData: true,
                subtree: true,
                attributes: true,
            })
        } catch (_) {
            observer = null
            timer = setTimeout(finish, settleMs)
            return
        }
        timer = setTimeout(finish, settleMs)
    })
}

/** How long a consumed delete key or beforeinput may take to render before
 * the native fallback runs. A model-owned editor can commit on a later task;
 * editing the DOM natively before that would leave its model, history and
 * caret out of sync. */
const DELETE_COMMIT_WAIT_MS = 250

/**
 * Delete a rich-editor selection that the caller has just applied. Pages
 * such as Jira keep their own selection state, updated from selectionchange,
 * and rebase raw DOM deletions flakily; yield one page turn and give them
 * a Backspace so their own handler can delete through their model, as open
 * lines do with Enter. Falls back to the native command when nobody takes
 * responsibility. Returns whether a deletion happened or was delegated.
 */
export function deleteRichSelection(
    e: HTMLElement,
    native: () => boolean,
    settleMs = 0,
): Promise<boolean> {
    return (async () => {
        const selection = e.ownerDocument.getSelection()
        const range = selection?.rangeCount
            ? selection.getRangeAt(0).cloneRange()
            : null
        const html = e.innerHTML
        const pageTurn = () =>
            new Promise<void>(resolve => setTimeout(resolve, 0))
        // A token editor can consume the deletion key for a selection that
        // covers a whole token and then leave the DOM untouched. Only in
        // that case (the page said it handled the key) wait for a change and
        // fall through to the next channel if none arrives. Unconsumed keys
        // keep the original one-turn path, where the native command works.
        // A page with a settle window (Notion) commits on a later task: the
        // mutation signal resolves the wait as soon as it commits, with the
        // settle budget as the timeout guard.
        const waitForChange = async (): Promise<boolean> => {
            if (e.innerHTML !== html) return true
            await waitForEditorChange(
                e,
                html,
                settleMs > 0 ? settleMs : DELETE_COMMIT_WAIT_MS,
            )
            return e.innerHTML !== html
        }
        await pageTurn()
        const consumed = dispatchSyntheticKey(e, "Backspace")
        if (consumed) {
            if (await waitForChange()) return true
        } else {
            await pageTurn()
            if (e.innerHTML !== html) return true
        }
        // Slate and other Level 2 editors ignore synthetic keydown entirely
        // and only follow beforeinput.
        const prevented = dispatchSyntheticBeforeInput(e)
        if (prevented) {
            if (await waitForChange()) return true
        } else {
            await pageTurn()
            if (e.innerHTML !== html) return true
        }
        // Nobody took it: re-apply the range (the page may have reacted to
        // the selection change) and delete natively.
        if (range && selection) {
            selection.setBaseAndExtent(
                range.startContainer, range.startOffset,
                range.endContainer, range.endOffset,
            )
            notifySelectionChange(e)
        }
        return native()
    })()
}

/** Attach the text a deletion removed to its result: Vim yanks every
 * delete and change, so the caller can store the unnamed register once the
 * page has accepted the edit. The payload is only reported on success. */
export function deletionOutcome(
    text: string,
    linewise: boolean,
    result: unknown,
): Register | false | Promise<Register | false> {
    const settle = (ok: unknown): Register | false =>
        ok ? { text, linewise } : false
    const pending = result as Promise<unknown> | null
    if (pending && typeof (pending as any).then === "function")
        return pending.then(settle)
    return settle(result)
}
