/** Guest activation lifecycle and the non-keyboard listeners.
 *
 * This module owns everything about *whether* the layer is active: focus and
 * mouse tracking, the insert/normal handoff, release to the host, external
 * Tridactyl bindings and the settings reaction. The key grammar lives in
 * `parser.ts`; dispatch lives in `router.ts`; `content.ts` wires them.
 */
import { state } from "../state"
import { isTextInput } from "../editor_utils"
import {
    DISCOVERY_CONTEXTS,
    fetchHostBindings,
    hostUsableHere,
    releaseToHost,
    requestHostRunBinding,
} from "../host"
import { runHostAction } from "../host_action"
import { IS_EMBEDDED, IS_OPTIONS } from "../frame"
import { isCommandlineElement } from "../commandline"
import { isEnabledFor, onSettingsChanged, settings } from "../settings"
import { setExternalBindings } from "../keymaps"
import { applyCustomCss, applyRingStyles } from "../style"
import {
    deepActiveElement,
    editorTarget,
    getCurrentEditor,
    noteEditor,
} from "../target"
import { setHostBindingHandler, setMode } from "../router"
import * as keycast from "../keycast"
import * as ui from "../ui"
import { isDomEditor } from "../vim/native_selection"
import { isUiTarget } from "./events"
import { describeElement, error, log } from "./log"

export interface LifecycleDeps {
    /** Drop the count and pending sequence (content owns the badge timer). */
    resetInput(): void
}

export interface Lifecycle {
    isActive(): boolean
    hostOwnsKeyboard(): boolean
    /** The first storage read is done; handlers may act. */
    setReady(): void
    syncStyles(): void
    activate(target: HTMLElement): void
    deactivate(): void
    release(): void
    activateIfFocused(): void
    /** Enter visual mode after a Shift-modified selection key settles. */
    scheduleSelectionCheck(editor: HTMLElement): void
    attach(): void
}

let active = false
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
let deps: LifecycleDeps = { resetInput: () => undefined }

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
    deps.resetInput()
    setMode("visual")
    log(`${source} selection -> VISUAL`)
    return true
}

/** Shift+Arrow updates the selection after the keydown handlers run. Check
 * on the next task, when the browser has moved the selection ends. */
function scheduleSelectionCheck(editor: HTMLElement): void {
    setTimeout(() => {
        enterVisualForSelection(editor, "keyboard")
    }, 0)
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
    } catch (failure) {
        hostOwnsKeyboard = false
        error("host action failed", describeElement(editor), failure)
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
    log("activated", describeElement(target))
    void refreshExternalBindings()
}

/** Drop the keyboard ownership and every transient a release or a
 * deactivation must not carry into the next activation. */
function standDown(): void {
    active = false
    mouseDownEditor = null
    state.mode = "insert"
    state.operator = null
    state.charCapture = null
    keycast.setActive(false)
    ui.setActive(false)
    deps.resetInput()
    clearExternalBindings()
}

function deactivate(): void {
    if (!active) return
    standDown()
    log("deactivated")
}

function release(): void {
    standDown()
    const editor = state.editor?.isConnected ? state.editor : null
    void releaseToHost(editor)
    log("released; the next key belongs to the host normal mode")
}

function activateIfFocused(): void {
    if (hostOwnsKeyboard) return
    if (!ready || active || !allowed()) return
    if (!document.hasFocus()) return
    const target = editorTarget(deepActiveElement(), { selection: false })
    if (target) activate(target)
}

function handleFocusIn(event: FocusEvent): void {
    if (hostOwnsKeyboard) return
    const eventTarget = event.composedPath?.()[0] ?? event.target
    if (isCommandlineElement(eventTarget)) return
    // Focus events must resolve the element they actually targeted. The
    // selection fallback would attribute focus that moved to the page to
    // the editor the user just left, keeping the badge on its old mode.
    const target = editorTarget(eventTarget, { selection: false })
    if (target) activate(target)
    else if (active && isUiTarget(eventTarget)) deactivate()
}

function handleMouseDown(event: MouseEvent): void {
    if (hostOwnsKeyboard) return
    const eventTarget = event.composedPath?.()[0] ?? event.target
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
}

function handleMouseUp(event: MouseEvent): void {
    if (hostOwnsKeyboard) return
    const startedIn = mouseDownEditor
    mouseDownEditor = null
    if (!startedIn || !active || event.button !== 0) return
    if (isCommandlineElement(event.composedPath?.()[0] ?? event.target)) return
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
        deps.resetInput()
        setMode("normal")
        log("mouse collapse -> NORMAL")
    }
}

function handleFocusOut(event: FocusEvent): void {
    if (hostOwnsKeyboard) return
    if (!active) return
    const next = event.relatedTarget as Element | null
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
}

function handleSettingsChanged(): void {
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
}

/** Returning to a tab where the editor kept focus: re-enter if a settings
 * change (e.g. a site being re-enabled) happened while the tab was hidden,
 * and refetch Tridactyl's external binds so a config change made while the
 * editor stayed focused is picked up without a reload. */
function handleWindowFocus(): void {
    if (active) {
        if (!hostOwnsKeyboard) void refreshExternalBindings()
        return
    }
    activateIfFocused()
}

export function createLifecycle(init: LifecycleDeps): Lifecycle {
    deps = init
    return {
        isActive: () => active,
        hostOwnsKeyboard: () => hostOwnsKeyboard,
        setReady: () => {
            ready = true
            syncStyles()
            activateIfFocused()
            ui.render()
        },
        syncStyles,
        activate,
        deactivate,
        release,
        activateIfFocused,
        scheduleSelectionCheck,
        attach: () => {
            document.addEventListener("focusin", handleFocusIn, true)
            document.addEventListener("mousedown", handleMouseDown, true)
            document.addEventListener("mouseup", handleMouseUp, true)
            document.addEventListener("focusout", handleFocusOut, true)
            window.addEventListener("focus", handleWindowFocus)
            onSettingsChanged(handleSettingsChanged)
        },
    }
}
