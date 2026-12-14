/** Guest entry point: wiring only.
 *
 * The activation lifecycle lives in `shell/lifecycle.ts`, the key grammar in
 * `shell/parser.ts` and the command dispatch in `router.ts`. This file owns
 * the keydown/keypress listeners, the insert-mode soft-line hook, the
 * playground channel and the boot order.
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
import { isModifierKey, keyFromEvent, tokenFor } from "./keys"
import { insertKeymap, modeKeymaps } from "./keymaps"
import { dispatchExstr, setMode } from "./router"
import { editorTarget, noteEditor } from "./target"
import { isEditorBlockableKey } from "./vim/modes"
import { dispatchSyntheticKey } from "./vim/dom/keys"
import {
    adapterFor,
    setAdapterReporter,
    setResolutionReporter,
} from "./editor/resolve"
import {
    applyStored,
    settings,
    settingsReady,
} from "./settings"
import * as ui from "./ui"
import * as keycast from "./keycast"
import { isCommandlineElement } from "./commandline"
import { IS_PLAYGROUND } from "./frame"
import { markReady } from "./testhook"
import { createLifecycle } from "./shell/lifecycle"
import { parseKey } from "./shell/parser"
import { eventElement, isBodyTarget, isUiTarget } from "./shell/events"
import { describeElement, error, log, warn } from "./shell/log"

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

/** The conditional insert-mode Enter check and the key handlers below use
 * the lifecycle for activation and release. */
const lifecycle = createLifecycle({ resetInput })

let pendingTimer = 0

function resetInput(): void {
    state.count = ""
    state.pendingKeys = []
    state.suffix = ""
    clearTimeout(pendingTimer)
    ui.render()
}

function armPendingTimeout(): void {
    clearTimeout(pendingTimer)
    pendingTimer = setTimeout(() => {
        if (!state.count && !state.pendingKeys.length) return
        resetInput()
    }, 1000)
}

function swallow(event: KeyboardEvent): void {
    // stopPropagation hides the key from the page while another listener on
    // the same window (Tridactyl) still observes it. Never use
    // stopImmediatePropagation: listener order between extensions is
    // unspecified.
    event.preventDefault()
    event.stopPropagation()
}

/** Apply the parser's count/pending result and keep the badge timer honest. */
function applyParserState(
    count: string,
    pendingKeys: string[],
    suffix: string,
): void {
    const changed = count !== state.count ||
        suffix !== state.suffix ||
        pendingKeys.join(" ") !== state.pendingKeys.join(" ")
    state.count = count
    state.pendingKeys = pendingKeys
    state.suffix = suffix
    if (state.count || state.pendingKeys.length) armPendingTimeout()
    else clearTimeout(pendingTimer)
    if (changed) ui.render()
}

function onKeyDown(event: KeyboardEvent): void {
    if (!event.isTrusted || event.isComposing) return
    if (lifecycle.hostOwnsKeyboard()) {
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
    if (!lifecycle.isActive() && isBodyTarget(eventTarget)) return

    // The selection fallback is only trustworthy once this frame is already
    // editing: after a release it would hand the next page key back to the
    // editor that still owns the last caret. UI targets such as links and
    // menus are always page focus and must release the layer instead.
    const target = editorTarget(eventTarget, {
        selection: lifecycle.isActive() && !isUiTarget(eventTarget),
    })
    if (!target) {
        if (lifecycle.isActive() && isUiTarget(eventTarget))
            lifecycle.deactivate()
        return
    }
    if (!lifecycle.isActive()) {
        lifecycle.activate(target)
        // The site is denied or settings have not loaded: leave the key to
        // the page instead of running the mode parser without an owner.
        if (!lifecycle.isActive()) return
    } else {
        noteEditor(target)
    }

    // Tridactyl or the page already consumed this key. Its bindings win.
    if (event.defaultPrevented) return

    const key = keyFromEvent(event)
    const token = tokenFor(key)
    if (state.mode !== "insert" && !isModifierKey(event.key) &&
        !event.repeat && token !== "Escape" && token !== "<C-[>")
        keycast.record(token)

    const result = parseKey(
        {
            mode: state.mode,
            count: state.count,
            pendingKeys: state.pendingKeys,
        },
        key,
        {
            blockUnmapped: settings.blockUnmapped,
            escapeReleases: settings.escapeReleases,
            insertEscapeKey: settings.insertEscapeKey,
        },
        { modeMaps: modeKeymaps, insertMap: insertKeymap },
    )
    if (result.action.type === "dispatch")
        keycast.setAction(result.action.command)
    applyParserState(
        result.next.count,
        result.next.pendingKeys,
        result.suffix,
    )

    if (result.action.type === "insert-enter") {
        // An empty soft line (Shift+Enter) is provisional: Enter turns it
        // into a block boundary instead of leaving a blank line behind.
        const adapter = adapterFor(target)
        if (!adapter?.promoteSoftLine) return
        swallow(event)
        void adapter.promoteSoftLine().then(promoted => {
            // Never lose the key: if the promotion could not act, hand
            // the page a plain Enter instead of swallowing it silently.
            if (!promoted && target.isConnected)
                dispatchSyntheticKey(target, { key: "Enter" })
        }).catch(failure => {
            error(
                "soft-line promotion failed",
                describeElement(target),
                failure,
            )
            if (target.isConnected)
                dispatchSyntheticKey(target, { key: "Enter" })
        })
        return
    }

    if (result.swallow) swallow(event)

    switch (result.action.type) {
        case "dispatch":
            void dispatchExstr(result.action.command, result.action.count)
            break
        case "insert-escape":
            setMode("normal")
            log("insert escape -> NORMAL")
            break
        case "release":
            lifecycle.release()
            break
        case "char": {
            const code = result.action.code
            void dispatchExstr(`vim.char_apply ${code}`)
            break
        }
        case "char-cancel":
            void dispatchExstr("vim.char_cancel")
            break
        case "operator-cancel":
            void dispatchExstr("vim.operator_cancel")
            break
        default:
            break
    }

    // A Shift-modified navigation key extends the native selection. If the
    // key map did not consume it, enter visual once the browser has applied
    // the range, so d/c/y act on it like a mouse selection.
    if (
        state.mode === "normal" &&
        event.shiftKey &&
        SELECTION_KEYS.has(event.key) &&
        !event.defaultPrevented
    )
        lifecycle.scheduleSelectionCheck(target)
}

function onKeyPress(event: KeyboardEvent): void {
    if (lifecycle.hostOwnsKeyboard()) return
    if (!event.isTrusted || !lifecycle.isActive() || state.mode === "insert")
        return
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

// Resolution and its failures are reported to the debug log (gated by
// `settings.debug`): which model a target loaded, and why a model editor
// declined. Without this a bridge failure declines every command in silence.
setAdapterReporter((element, adapter) =>
    log(
        "adapter",
        adapter.id,
        `(${adapter.kind})`,
        "for",
        describeElement(element),
        adapter.capabilities,
    ))
setResolutionReporter((element, reason) =>
    warn("no editor adapter for", describeElement(element), "-", reason))

lifecycle.attach()
window.addEventListener("keydown", onKeyDown, true)
window.addEventListener("keypress", onKeyPress, true)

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
        markReady()
        lifecycle.setReady()
        log("loaded on", location.href)
        notifyPlaygroundReady()
    })
}

if (document.readyState === "loading")
    document.addEventListener("DOMContentLoaded", boot, { once: true })
else boot()
