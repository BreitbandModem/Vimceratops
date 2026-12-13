/** Finding the editable element the Vim commands should act on.
 *
 * Tridactyl tracked the last focused input in core. The guest resolves the
 * target from the event/selection instead, which matters on Notion: its
 * document.activeElement can be an overlay or a `.whenContentEditable`
 * wrapper while the caret is live in a block.
 */

import { state } from "./state"
import { isEnabledFor, settings } from "./settings"
import { IS_EMBEDDED, IS_OPTIONS } from "./frame"

import { isDomEditor } from "./vim/native_selection"
const TEXT_INPUT_TYPES = new Set([
    "text",
    "search",
    "email",
    "url",
    "tel",
    "number",
    "date",
    "password",
])

/** Fields where an always-on modal key layer would be surprising or unsafe:
 * password boxes, payment-card fields, and the standard password-manager
 * autocomplete hints. Keeping the layer off these fields is the safer
 * default for a general-purpose add-on; the engine still works everywhere
 * else. */
const SENSITIVE_AUTOCOMPLETE = /^(cc-|current-password$|new-password$)/
const SENSITIVE_NAME =
    /(?:password|passwd|passcode|\bpwd\b|\bcvv\b|\bcvc\b|security[-_ ]?code|card[-_ ]?number|credit[-_ ]?card|cc[-_ ]?(?:num|number|name|exp|type)|expir(?:y|ation))/i

function isSensitiveInput(input: HTMLInputElement): boolean {
    if (settings.includeSensitiveFields) return false
    if ((input.type || "").toLowerCase() === "password") return true
    const autocomplete = (input.getAttribute("autocomplete") || "").trim()
    if (SENSITIVE_AUTOCOMPLETE.test(autocomplete)) return true
    const hint = [
        input.name,
        input.id,
        input.getAttribute("aria-label") || "",
    ].join(" ")
    return SENSITIVE_NAME.test(hint)
}

export function deepActiveElement(doc: Document = document): HTMLElement | null {
    let element: Element | null = doc.activeElement
    while (element) {
        let shadow: ShadowRoot | null = null
        try {
            shadow =
                ((element as any).openOrClosedShadowRoot as ShadowRoot | null) ??
                null
        } catch (_) {
            shadow = null
        }
        if (shadow?.activeElement) {
            element = shadow.activeElement
            continue
        }
        if (element.tagName === "IFRAME" || element.tagName === "FRAME") {
            try {
                const inner = (element as HTMLIFrameElement).contentDocument
                    ?.activeElement
                if (inner) {
                    element = inner
                    continue
                }
            } catch (_) {
                // Cross-origin frame: the iframe's own content script handles it.
            }
        }
        break
    }
    return element as HTMLElement | null
}

export function isEditableElement(element: Element | null): element is HTMLElement {
    if (!element) return false
    // On the options page only the marked CSS/keymap textareas are editors;
    // the rest of the form keeps its normal keyboard behaviour.
    if (IS_OPTIONS && !element.closest("[data-vimceratops-editor]"))
        return false
    const nodeName = element.nodeName.toUpperCase()
    if (nodeName === "INPUT") {
        const input = element as HTMLInputElement
        return (
            !input.disabled &&
            !input.readOnly &&
            !isSensitiveInput(input) &&
            TEXT_INPUT_TYPES.has((input.type || "text").toLowerCase())
        )
    }
    if (nodeName === "TEXTAREA") {
        const textarea = element as HTMLTextAreaElement
        return !textarea.disabled && !textarea.readOnly
    }
    const host = editingHost(element)
    return !!host
}

/** The contenteditable host an element is inside, or null. */
export function editingHost(element: Element | null): HTMLElement | null {
    if (!element || typeof element.closest !== "function") return null
    const host = element.closest<HTMLElement>('[contenteditable="true"]')
    if (host) return host
    if (isDomEditor(element as HTMLElement)) return element as HTMLElement
    return null
}

/** Page-owned dialog roots. A host action that opens one of these owns the
 * keyboard: Slack's "Add link" modal, for example, marks its content with
 * role="dialog" but leaves aria-modal="false". */
export const DIALOG_SELECTOR = [
    "dialog[open]",
    '[role="dialog"]',
    '[role="alertdialog"]',
    '[aria-modal="true"]',
].join(",")

/** Whether a dialog root is rendered. Real browsers answer through
 * `checkVisibility`; the jsdom unit tests fall back to the element's own
 * computed style and explicit hidden markers. */
function isDialogVisible(element: Element): boolean {
    if (!element.isConnected) return false
    if (element.closest('[hidden], [aria-hidden="true"]')) return false
    const check = (element as any).checkVisibility
    if (typeof check === "function") {
        try {
            return check.call(element)
        } catch (_) {
            // Older engines reject the options object; fall through.
        }
    }
    const style = element.ownerDocument.defaultView?.getComputedStyle(element)
    return !style || (style.display !== "none" && style.visibility !== "hidden")
}

/** The dialog roots that are rendered right now. Snapshot this before a host
 * action and pass it to `pageTookOver` to notice a modal that appeared even
 * if it did not take focus. */
export function visibleDialogs(
    doc: Document = document,
): Set<Element> {
    const dialogs = new Set<Element>()
    for (const element of Array.from(doc.querySelectorAll(DIALOG_SELECTOR)))
        if (isDialogVisible(element)) dialogs.add(element)
    return dialogs
}

function insideEditor(editor: HTMLElement, element: Element | null): boolean {
    return !!element && (element === editor || editor.contains(element))
}

/** Whether the page deliberately took the caret away from the editor while a
 * host action ran. Either focus landed in another editable (Slack focuses its
 * URL input) or in / on a dialog, or the action opened a new visible dialog
 * without focusing it. Focus on ordinary page chrome (a hinted link or
 * toolbar button) is not a takeover: the guest restores its editor there. */
export function pageTookOver(
    editor: HTMLElement,
    beforeDialogs: ReadonlySet<Element> = new Set(),
): boolean {
    const doc = editor.ownerDocument
    const active = deepActiveElement(doc)
    if (active && !insideEditor(editor, active)) {
        if (active.closest(DIALOG_SELECTOR)) return true
        if (isEditableElement(active)) return true
    }
    for (const dialog of visibleDialogs(doc))
        if (!beforeDialogs.has(dialog)) return true
    return false
}

function elementOf(target: EventTarget | null): Element | null {
    if (!target) return null
    if ((target as Node).nodeType === 1) return target as Element
    return (target as Node).parentElement
}

/** Descend through open or closed shadow roots to the focused element. Key
 * events inside a shadow tree are retargeted to the host; the host's
 * openOrClosedShadowRoot (Firefox) still reaches the real editor. */
function deepElement(element: Element | null): Element | null {
    let current = element
    while (current) {
        let shadow: ShadowRoot | null = null
        try {
            shadow =
                ((current as any).openOrClosedShadowRoot as ShadowRoot | null) ??
                ((current as any).shadowRoot as ShadowRoot | null)
        } catch (_) {
            shadow = null
        }
        if (shadow?.activeElement) {
            current = shadow.activeElement
            continue
        }
        break
    }
    return current
}

function selectionHost(): HTMLElement | null {
    const selection = document.getSelection()
    if (!selection) return null
    const node = selection.focusNode || selection.anchorNode
    if (!node || node.ownerDocument !== document) return null
    const element = node.nodeType === 1 ? (node as Element) : node.parentElement
    return editingHost(element)
}

function isBodyTarget(target: EventTarget | null): boolean {
    return target === document.body || target === document.documentElement
}

export interface EditorTargetOptions {
    /** Fall back to the document selection when the event target is not
     * itself editable. Key events inside Notion's block wrapper need this;
     * pointer and focus events must not, or a click on the page resolves
     * back to the editor the user just left. */
    selection?: boolean
}

/** Resolve an editor from the element a key or pointer event targeted.
 *
 * The selection fallback is only used for a real element target. After a
 * release the next key targets <body>; that must stay outside the editor or
 * the first Escape would only re-enter the layer. */
export function editorTarget(
    target: EventTarget | null,
    options: EditorTargetOptions = {},
): HTMLElement | null {
    const element = deepElement(elementOf(target))
    if (!element) return null
    if (isEditableElement(element)) {
        // A key event can target a block inside one editable host (Notion).
        // The command surface belongs to the editable host, not the block.
        const host = editingHost(element)
        return host ?? element
    }
    const host = editingHost(element)
    if (host) return host
    if (isBodyTarget(target)) return null
    if (options.selection === false) return null
    return selectionHost()
}

/** The editor for a command. The key handler records the event target here;
 * fall back to the active element/selection for commands invoked by other
 * paths (tests, prompts). */
export function getCurrentEditor(): HTMLElement | null {
    // Defence in depth: even a command invoked outside the key handlers (a
    // test hook, a future commandline) must not touch a denied site. Embedded
    // editors (the options page and the playground) are always allowed.
    if (!IS_EMBEDDED && !isEnabledFor(location.hostname)) return null
    if (state.editor && state.editor.isConnected) return state.editor
    const active = deepActiveElement()
    if (isEditableElement(active)) {
        state.editor = active
        return active
    }
    const host = editingHost(active)
    if (host) {
        state.editor = host
        return host
    }
    const selected = selectionHost()
    if (selected) {
        state.editor = selected
        return selected
    }
    return null
}

export function noteEditor(element: HTMLElement | null): void {
    if (element && isEditableElement(element)) state.editor = element
}
