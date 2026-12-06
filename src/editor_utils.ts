/** Element helpers used by the extracted engine.
 *
 * Tridactyl's original `editor_utils.ts` also contained text.* helpers and
 * HTML-editor scaffolding that the Vim engine never calls. This is the
 * subset the engine actually uses.
 */

/** True for an input or textarea in any realm. Element types from another
 * window (an iframe's document) do not match this realm's constructors, so
 * `instanceof HTMLInputElement` is false for a perfectly ordinary field
 * inside a same-origin frame. */
export function isTextInput(
    e: any,
): e is HTMLInputElement | HTMLTextAreaElement {
    return !!e && (e.nodeName === "INPUT" || e.nodeName === "TEXTAREA")
}

/** True for a textarea in any realm. */
export function isTextArea(e: any): e is HTMLTextAreaElement {
    return !!e && e.nodeName === "TEXTAREA"
}

/** True for an HTML element in any realm. */
export function isHTMLElement(e: any): e is HTMLElement {
    const win = e?.ownerDocument?.defaultView
    return !!win && e instanceof win.HTMLElement
}

/** Apply a function to an element. Some input types (email, number, …) have
 * no selection API; temporarily convert them to text so the engine can use
 * selectionStart/setSelectionRange, then restore the original type. */
export function applyToElem(e: any, fn: (e: any) => any) {
    if (isTextInput(e) && e.nodeName === "INPUT") {
        const input = e as HTMLInputElement
        if (input.type === "text") return fn(e)
        const type = input.type
        input.type = "text"
        try {
            return fn(e)
        } finally {
            input.type = type
        }
    }
    return fn(e)
}
