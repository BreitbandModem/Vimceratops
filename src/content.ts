/** Guest entry point: key listeners, mode parsing, activation and release.
 *
 * Coexistence model (validated against Tridactyl):
 * - Tridactyl stays in insert (its pass-through state); this extension
 *   never asks it to change mode.
 * - The user unbinds insert/input <Escape>/<C-[> in Tridactyl, or does not
 *   run Tridactyl at all.
 * - Escape in guest insert enters guest normal; Escape in guest normal blurs
 *   the editor, so the next key is the host's normal key.
 */

import { state } from "./state"
import {
    isModifierKey,
    isPrintableKey,
    keyFromEvent,
    tokenFor,
    Key,
} from "./keys"
import { Keymap, matchKeymap } from "./keymap"
import { insertKeymap, modeKeymaps, setExternalBindings } from "./keymaps"
import { dispatchExstr, setHostBindingHandler, setMode } from "./router"
import {
    deepActiveElement,
    editorTarget,
    getCurrentEditor,
    noteEditor,
} from "./target"
import {
    DISCOVERY_CONTEXTS,
    fetchHostBindings,
    hostUsableHere,
    releaseToHost,
    requestHostRunBinding,
} from "./host"
import { runHostAction } from "./host_action"
import { isTextInput } from "./editor_utils"
import { isEditorBlockableKey } from "./vim/modes"
import { dispatchSyntheticKey } from "./vim/dom/keys"
import { canPromoteSoftLine, promoteSoftLine } from "./vim/soft_line"
import {
    applyStored,
    isEnabledFor,
    onSettingsChanged,
    settings,
    settingsReady,
} from "./settings"
import * as ui from "./ui"
import * as keycast from "./keycast"
import { isCommandlineElement } from "./commandline"
import { IS_EMBEDDED, IS_OPTIONS, IS_PLAYGROUND } from "./frame"
import { applyCustomCss, applyRingStyles } from "./style"
import { markReady } from "./testhook"

import { isDomEditor } from "./vim/native_selection"
const UI_TARGETS =
    'button, [role="button"], a, [role="menu"], [role="menuitem"], ' +
    '[role="dialog"], [role="toolbar"], [role="listbox"], input, select, ' +
    "textarea, iframe, frame"

/** Keys whose Shift-modified form extends a selection in a text field. The
 * browser applies the selection after the keydown handlers finish, so the
 * check runs on the next task. */
const SELECTION_KEYS = new Set([
    "ArrowLeft",
    "ArrowRight",
    "ArrowUp",
    "ArrowDown",
    "Home",
    "End",
    "PageUp",
    "PageDown",
])

let active = false
let pending: string[] = []
let count = ""
let pendingTimer = 0
/** Whether the first storage read has completed. Key and focus handlers do
 * nothing before it, so a denied site never briefly activates. */
let ready = false
/** The editor a primary-button press started in. The mouseup handler uses
 * it to tell a selection this layer should own from one made on the page. */
let mouseDownEditor: HTMLElement | null = null
/** Whether Tridactyl owns the keyboard for an external binding. While set,
 * the guest parses nothing, restores nothing, and does not react to
 * focus/mouse changes. */
let hostOwnsKeyboard = false
let hostUnavailableNotified = false
/** Guards against a stale bindings fetch winning a race with a deactivate or
 * a newer activation. */
let bindingsGeneration = 0

function log(...args: unknown[]): void {
    if (settings.debug) console.info("[vimceratops]", ...args)
}

/** The playground and the options-page editors must run even when the global
 * switch or a site rule would deny a normal page. */
function allowed(): boolean {
    return IS_EMBEDDED || isEnabledFor(location.hostname)
}

/** Apply the built-in ring and the user's stylesheet in enabled frames. The
 * custom stylesheet is not injected into the settings page itself, where it
 * could break the form. */
function syncStyles(): void {
    const enabled = allowed()
    applyRingStyles(enabled && settings.ringEnabled)
    applyCustomCss(
        enabled && !IS_OPTIONS ? settings.customCss : "",
    )
}

function isEscape(event: KeyboardEvent): boolean {
    return event.key === "Escape" || (event.ctrlKey && event.key === "[")
}

/** The key that leaves insert mode. It defaults to Escape; changing it lets
 * Escape reach the page while editing. Ctrl-[ stays a permanent alias. */
function isInsertEscape(event: KeyboardEvent): boolean {
    const token = tokenFor(keyFromEvent(event))
    return token === settings.insertEscapeKey || token === "<C-[>"
}

function eventElement(event: Event): EventTarget | null {
    const path = event.composedPath?.()
    return path && path.length ? path[0] : event.target
}

function isBodyTarget(target: EventTarget | null): boolean {
    return target === document.body || target === document.documentElement
}

function isUiTarget(target: EventTarget | null): boolean {
    const element = target as Element | null
    return !!element?.closest?.(UI_TARGETS)
}

/** Whether the editor currently holds a non-collapsed selection. Text
 * fields expose their own selection; rich editors use the document's,
 * which must be wholly inside this editor. */
function hasEditorSelection(editor: HTMLElement): boolean {
    if (isTextInput(editor)) {
        try {
            return editor.selectionStart !== null &&
                editor.selectionEnd !== null &&
                editor.selectionStart !== editor.selectionEnd
        } catch (_) {
            // Some input types have no selection API.
            return false
        }
    }
    if (!isDomEditor(editor)) return false
    const selection = editor.ownerDocument.getSelection()
    if (!selection || selection.isCollapsed) return false
    const { anchorNode, focusNode } = selection
    return !!anchorNode && !!focusNode &&
        editor.contains(anchorNode) && editor.contains(focusNode)
}

/** Enter visual mode for a selection the user just made. The selection itself
 * is the visual range; only the mode needs to catch up. */
function enterVisualForSelection(
    editor: HTMLElement,
    source: "mouse" | "keyboard",
): boolean {
    if (!active || state.mode !== "normal" || state.editor !== editor)
        return false
    if (!editor.isConnected || !hasEditorSelection(editor)) return false
    resetPending()
    setMode("visual")
    log(`${source} selection -> VISUAL`)
    return true
}

/** Shift+Arrow updates the selection after the keydown handlers run. Check
 * on the next task, when the browser has moved the selection ends. */
function scheduleKeyboardSelectionCheck(editor: HTMLElement): void {
    setTimeout(() => {
        enterVisualForSelection(editor, "keyboard")
    }, 0)
}

function swallow(event: KeyboardEvent): void {
    // stopPropagation hides the key from the page while another listener on
    // the same window (Tridactyl) still observes it. Never use
    // stopImmediatePropagation: listener order between extensions is
    // unspecified.
    event.preventDefault()
    event.stopPropagation()
}

function resetPending(): void {
    pending = []
    count = ""
    state.suffix = ""
    clearTimeout(pendingTimer)
    ui.render()
}

function takeCount(): number {
    const value = Number(count) || 1
    count = ""
    return Math.min(value, 1000)
}

function armPendingTimeout(): void {
    clearTimeout(pendingTimer)
    pendingTimer = setTimeout(() => {
        if (!pending.length && !count) return
        resetPending()
    }, 1000)
}

/** Fetch the host's external keys for this page and merge them into the guest
 * maps. A missing or unpatched host answers with an empty map. The reserved
 * host-protocol context is never requested, so its keys are not merged. */
async function refreshExternalBindings(): Promise<void> {
    if (!hostUsableHere()) return
    const generation = ++bindingsGeneration
    const bindings = await fetchHostBindings(DISCOVERY_CONTEXTS)
    // Deactivated, released, or activated again while this was in flight.
    if (generation !== bindingsGeneration) return
    setExternalBindings(bindings)
}

/** Drop the synthetic maps so the next activation refetches. Tridactyl config
 * changes made while the guest stays focused are picked up by a reload or a
 * refocus, not by a live subscription. */
function clearExternalBindings(): void {
    bindingsGeneration++
    setExternalBindings({})
}

function notifyHostUnavailable(): void {
    if (hostUnavailableNotified) return
    hostUnavailableNotified = true
    ui.notice("Tridactyl binding unavailable")
    log("Tridactyl host binding unavailable")
}

function suspendForHost(suspended: boolean): void {
    hostOwnsKeyboard = suspended
}

/** Run a Tridactyl external binding from a guest normal, visual or
 * visual-line mode. The guest keeps its mode and selection; the host owns the
 * keyboard until the binding resolves. */
async function startHostBinding(context: string, key: string): Promise<void> {
    if (hostOwnsKeyboard) return
    const editor = getCurrentEditor()
    if (!editor) return
    try {
        await runHostAction({
            editor,
            mode: state.mode,
            run: async () => {
                const result = await requestHostRunBinding(context, key)
                if (!result.handled) {
                    log("host binding was not handled", context, key)
                    notifyHostUnavailable()
                }
            },
            setSuspended: suspendForHost,
            setMode,
            onEditorLost: deactivate,
            onPageTookOver: deactivate,
        })
    } catch (error) {
        hostOwnsKeyboard = false
        console.error("[vimceratops] host action failed", error)
    }
}

setHostBindingHandler(startHostBinding)

function activate(target: HTMLElement): void {
    // Settings may deny this site (global switch or a site rule), or may not
    // have loaded yet. Refusing here keeps every later handler honest.
    if (!ready || !allowed()) return
    noteEditor(target)
    if (active) return
    active = true
    state.mode = "insert"
    state.suffix = ""
    keycast.setActive(true)
    ui.setActive(true)
    log("activated", target)
    void refreshExternalBindings()
}

function deactivate(): void {
    if (!active) return
    active = false
    mouseDownEditor = null
    state.mode = "insert"
    keycast.setActive(false)
    ui.setActive(false)
    resetPending()
    clearExternalBindings()
}

function release(): void {
    active = false
    mouseDownEditor = null
    state.mode = "insert"
    keycast.setActive(false)
    ui.setActive(false)
    resetPending()
    clearExternalBindings()
    const editor = state.editor?.isConnected ? state.editor : null
    void releaseToHost(editor)
    log("released; the next key belongs to the host normal mode")
}

function handleCount(event: KeyboardEvent, token: string): boolean {
    if (
        state.mode !== "normal" &&
        state.mode !== "visual" &&
        state.mode !== "visualline" &&
        state.mode !== "operator"
    )
        return false
    if (pending.length) return false
    if (!count) {
        if (/^[1-9]$/.test(token)) {
            swallow(event)
            count = token
            state.suffix = count
            armPendingTimeout()
            ui.render()
            return true
        }
        return false
    }
    if (/^[0-9]$/.test(token)) {
        swallow(event)
        count += token
        state.suffix = count
        armPendingTimeout()
        ui.render()
        return true
    }
    return false
}

function handleChar(event: KeyboardEvent): void {
    if (isModifierKey(event.key) || event.repeat) return
    swallow(event)
    const key = keyFromEvent(event)
    resetPending()
    if (isPrintableKey(key)) {
        const code = key.key.codePointAt(0)
        if (code !== undefined) void dispatchExstr(`vim.char_apply ${code}`)
        else void dispatchExstr("vim.char_cancel")
    } else {
        void dispatchExstr("vim.char_cancel")
    }
}

function swallowIfEditing(event: KeyboardEvent, key: Key): void {
    if (isEditorBlockableKey(key)) swallow(event)
}

function handleMappedKey(event: KeyboardEvent, key: Key, token: string): void {
    const map: Keymap | undefined = modeKeymaps[state.mode]
    if (!map) {
        swallowIfEditing(event, key)
        return
    }
    const sequence = pending.concat(token)
    const match = matchKeymap(map, sequence)

    if (match.command) {
        swallow(event)
        const repeat = takeCount()
        keycast.setAction(match.command)
        resetPending()
        void dispatchExstr(match.command, repeat)
        return
    }
    if (match.prefix) {
        swallow(event)
        pending = sequence
        state.suffix = pending.join("")
        armPendingTimeout()
        ui.render()
        return
    }

    // No map matched. Vim swallows editing keys so they cannot type behind
    // the mode's back, and lets navigation keys reach the page.
    const mode = state.mode
    resetPending()
    if (mode === "operator") {
        swallowIfEditing(event, key)
        void dispatchExstr("vim.operator_cancel")
        return
    }
    if (mode === "normal" && !settings.blockUnmapped) return
    swallowIfEditing(event, key)
}

function onKeyDown(event: KeyboardEvent): void {
    if (!event.isTrusted || event.isComposing) return
    if (hostOwnsKeyboard) {
        // Tridactyl owns the keyboard. Keep a key from editing the still-
        // focused source editor while hint mode starts, but leave propagation
        // alone: Tridactyl's listener must still receive the key.
        if (isEditorBlockableKey(keyFromEvent(event))) event.preventDefault()
        return
    }
    if (event.altKey || event.metaKey) return

    // Released: the next key belongs to the page (or Tridactyl normal).
    const eventTarget = eventElement(event)
    if (isCommandlineElement(eventTarget)) return
    if (!active && isBodyTarget(eventTarget)) return

    // The selection fallback is only trustworthy once this frame is already
    // editing: after a release it would hand the next page key back to the
    // editor that still owns the last caret. UI targets such as links and
    // menus are always page focus and must release the layer instead.
    const target = editorTarget(eventTarget, {
        selection: active && !isUiTarget(eventTarget),
    })
    if (!target) {
        if (active && isUiTarget(eventTarget)) deactivate()
        return
    }
    if (!active) {
        activate(target)
        // The site is denied or settings have not loaded: leave the key to
        // the page instead of running the mode parser without an owner.
        if (!active) return
    } else noteEditor(target)

    // Tridactyl or the page already consumed this key. Its bindings win.
    if (event.defaultPrevented) return

    if (state.mode === "insert") {
        if (isInsertEscape(event)) {
            swallow(event)
            setMode("normal")
            log("insert escape -> NORMAL")
            return
        }
        const insertMatch = matchKeymap(insertKeymap, [
            tokenFor(keyFromEvent(event)),
        ])
        if (insertMatch.command) {
            swallow(event)
            void dispatchExstr(insertMatch.command)
            return
        }
        // An empty soft line (Shift+Enter) is provisional: Enter turns it
        // into a block boundary instead of leaving a blank line behind.
        if (
            event.key === "Enter" &&
            !event.shiftKey &&
            !event.ctrlKey &&
            canPromoteSoftLine(target)
        ) {
            swallow(event)
            void promoteSoftLine(target).then(promoted => {
                // Never lose the key: if the promotion could not act, hand
                // the page a plain Enter instead of swallowing it silently.
                if (!promoted && target.isConnected)
                    dispatchSyntheticKey(target, { key: "Enter" })
            })
        }
        return
    }

    if (isModifierKey(event.key)) return

    const key = keyFromEvent(event)
    const token = tokenFor(key)
    if (!event.repeat && token !== "Escape" && token !== "<C-[>")
        keycast.record(token)

    if (state.mode === "char") {
        handleChar(event)
        return
    }

    if (state.mode === "normal" && isEscape(event)) {
        swallow(event)
        if (pending.length || count) resetPending()
        else if (settings.escapeReleases) release()
        return
    }

    if (handleCount(event, token)) return
    handleMappedKey(event, key, token)

    // A Shift-modified navigation key extends the native selection. If the
    // key map did not consume it, enter visual once the browser has applied
    // the range, so d/c/y act on it like a mouse selection.
    if (
        state.mode === "normal" &&
        event.shiftKey &&
        SELECTION_KEYS.has(event.key) &&
        !event.defaultPrevented
    )
        scheduleKeyboardSelectionCheck(target)
}

function onKeyPress(event: KeyboardEvent): void {
    if (hostOwnsKeyboard) return
    if (!event.isTrusted || !active || state.mode === "insert") return
    if (state.mode === "normal" && !settings.blockUnmapped) return
    const eventTarget = eventElement(event)
    if (isCommandlineElement(eventTarget)) return
    if (isBodyTarget(eventTarget)) return
    if (!editorTarget(eventTarget)) return
    if (event.key.length === 1) swallow(event)
}

// ------------------------------------------------------------- lifecycle

if ((window as unknown as { __vimceratopsLoaded?: boolean }).__vimceratopsLoaded)
    throw new Error("vimceratops already loaded")
;(window as unknown as { __vimceratopsLoaded?: boolean }).__vimceratopsLoaded =
    true

document.addEventListener(
    "focusin",
    event => {
        if (hostOwnsKeyboard) return
        const eventTarget = eventElement(event)
        if (isCommandlineElement(eventTarget)) return
        // Focus events must resolve the element they actually targeted. The
        // selection fallback would attribute focus that moved to the page to
        // the editor the user just left, keeping the badge on its old mode.
        const target = editorTarget(eventTarget, { selection: false })
        if (target) activate(target)
        else if (active && isUiTarget(eventTarget)) deactivate()
    },
    true,
)

document.addEventListener(
    "mousedown",
    event => {
        if (hostOwnsKeyboard) return
        const eventTarget = eventElement(event)
        if (isCommandlineElement(eventTarget)) return
        const target = editorTarget(eventTarget, { selection: false })
        // A press on non-editable chrome inside the active editor still
        // belongs to it: Ace's rendered text layer sits beside the hidden
        // textarea, and a pill's remove control sits inside its bar. The
        // real input keeps focus there, so no focusin reactivates the layer
        // after this press. Treat it as starting in the editor instead.
        const activeEditor = active && state.editor?.isConnected
            ? state.editor
            : null
        const pressedInside = !target && !!activeEditor &&
            deepActiveElement() === activeEditor
        // Only a primary-button press inside an editor can start a selection
        // this layer owns. The mouseup handler consumes this marker.
        mouseDownEditor = event.button === 0
            ? target ?? (pressedInside ? activeEditor : null)
            : null
        if (target) activate(target)
        else if (pressedInside) noteEditor(activeEditor)
        else if (active) deactivate()
    },
    true,
)

document.addEventListener(
    "mouseup",
    event => {
        if (hostOwnsKeyboard) return
        const startedIn = mouseDownEditor
        mouseDownEditor = null
        if (!startedIn || !active || event.button !== 0) return
        if (isCommandlineElement(eventElement(event))) return
        if (!startedIn.isConnected) return

        // A mouse selection in normal mode becomes visual, so the next key
        // acts on it: d deletes it, y yanks it, motions extend it. Insert
        // mode stays insert: dragging there still replaces text normally.
        if (state.mode === "normal") {
            enterVisualForSelection(startedIn, "mouse")
            return
        }

        // Clicking to collapse a visual selection exits visual, as Escape
        // would. Without this the badge would keep claiming VISUAL while the
        // next d starts an operator on a collapsed caret.
        if (state.mode === "visual" || state.mode === "visualline") {
            if (hasEditorSelection(startedIn)) return
            resetPending()
            setMode("normal")
            log("mouse collapse -> NORMAL")
        }
    },
    true,
)

document.addEventListener(
    "focusout",
    event => {
        if (hostOwnsKeyboard) return
        if (!active) return
        const next = (event as FocusEvent).relatedTarget as Element | null
        if (next) {
            if (
                isCommandlineElement(next) ||
                editorTarget(next, { selection: false })
            )
                return
            // A page control took focus (e.g. Tab to a link). Non-control
            // wrappers are left to focusin: Notion focuses an overlay while
            // the caret stays in a block.
            if (isUiTarget(next)) deactivate()
            return
        }
        // No related target means focus went to the document or left the
        // window entirely. Wait for that to settle: a tab switch must keep
        // the mode, while an editor that lost focus on the page must not.
        // Re-resolve the active element because focus may have moved again
        // (e.g. from blank space into another field) before this runs.
        setTimeout(() => {
            if (hostOwnsKeyboard) return
            if (!active || !document.hasFocus()) return
            if (!editorTarget(deepActiveElement(), { selection: false }))
                deactivate()
        }, 0)
    },
    true,
)

window.addEventListener("keydown", onKeyDown, true)
window.addEventListener("keypress", onKeyPress, true)

function activateIfFocused(): void {
    if (hostOwnsKeyboard) return
    if (!ready || active || !allowed()) return
    if (!document.hasFocus()) return
    const target = editorTarget(deepActiveElement(), { selection: false })
    if (target) activate(target)
}

function notifyPlaygroundReady(): void {
    if (!IS_PLAYGROUND || window.parent === window) return
    try {
        window.parent.postMessage({ __vimceratopsPlayground: "ready" }, "*")
    } catch (_) {
        // A detached playground has no parent to answer.
    }
}

if (IS_PLAYGROUND) {
    // The options page owns the playground. Settings arrive in memory only;
    // they are never written to storage by this channel.
    window.addEventListener("message", event => {
        if (event.source !== window.parent) return
        const data = event.data
        if (!data) return
        if (data.__vimceratopsPlayground === "ping") {
            notifyPlaygroundReady()
            return
        }
        if (data.__vimceratopsPlayground !== "settings") return
        if (data.settings && typeof data.settings === "object")
            applyStored(data.settings)
    })
}

function boot(): void {
    void settingsReady.then(() => {
        ready = true
        markReady()
        syncStyles()
        activateIfFocused()
        ui.render()
        log("loaded on", location.href)
        notifyPlaygroundReady()
    })
}

// The options page writes storage; a live tab must react without a reload.
onSettingsChanged(() => {
    syncStyles()
    if (hostOwnsKeyboard) return
    if (!ready) return
    if (!allowed()) {
        if (active) deactivate()
        ui.render()
        return
    }
    if (!document.hasFocus()) {
        // Another tab owns the settings change. The badge/tab is not focused;
        // the next focus event decides whether to activate.
        ui.render()
        return
    }
    if (active) {
        const target = editorTarget(deepActiveElement(), { selection: false })
        if (target) {
            noteEditor(target)
            ui.render()
        } else {
            deactivate()
        }
        return
    }
    activateIfFocused()
    ui.render()
})

// Returning to a tab where the editor kept focus: re-enter if a settings
// change (e.g. a site being re-enabled) happened while the tab was hidden,
// and refetch Tridactyl's external binds so a config change made while the
// editor stayed focused is picked up without a reload.
window.addEventListener("focus", () => {
    if (active) {
        if (!hostOwnsKeyboard) void refreshExternalBindings()
        return
    }
    activateIfFocused()
})

if (document.readyState === "loading")
    document.addEventListener("DOMContentLoaded", boot, { once: true })
else boot()
