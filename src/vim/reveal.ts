import { isDomEditor } from "./native_selection"
/** Keeping the caret and search matches in view.
 *
 * Programmatically moving a selection never scrolls, so rich editors need an
 * explicit reveal or the viewport silently stops following the caret. */

/** Context left around a revealed target. The block model does not expose the
 * computed line height, so estimate it from the range's own height. */
function marginFor(rect: DOMRect): number {
    return Math.max(rect.height, 16) * 10
}

/** The nearest ancestor that scrolls vertically, if the target is inside a
 * scroll container rather than the window (a modal body, a code pane). */
function scrollContainer(node: Node, win: Window): HTMLElement | null {
    const start = node.nodeType === Node.ELEMENT_NODE
        ? node as Element
        : node.parentElement
    const body = win.document.body
    const root = win.document.documentElement
    for (let element = start;
        element && element !== body && element !== root;
        element = element.parentElement) {
        const overflow = win.getComputedStyle(element).overflowY
        if (!/(auto|scroll|overlay)/.test(overflow)) continue
        if (element.scrollHeight > element.clientHeight)
            return element as HTMLElement
    }
    return null
}

/** Reveal a range, leaving ten lines of context around it. Range rectangles
 * are viewport-relative, so a scroll container is handled by moving its own
 * scroll offset. The view moves just enough to keep the context visible
 * rather than re-centring on every keystroke. */
export function revealRange(e: HTMLElement, range: Range): void {
    if (!isDomEditor(e)) return
    const win = e.ownerDocument.defaultView
    if (!win) return
    // jsdom has no layout: there is nothing to scroll without the range box.
    if (typeof range.getBoundingClientRect !== "function") return
    const rect = range.getBoundingClientRect()
    if (!rect.width && !rect.height && !rect.top && !rect.bottom &&
        !rect.left && !rect.right) return

    const scroller = scrollContainer(range.startContainer, win)
    const box = scroller?.getBoundingClientRect()
    // Clip to the window too: a modal's scroll area can itself sit partly
    // outside the viewport.
    const top = box ? Math.max(box.top, 0) : 0
    const bottom = box ? Math.min(box.bottom, win.innerHeight) : win.innerHeight
    const visible = bottom - top
    if (visible <= 0) {
        scrollWindow(win, rect)
        return
    }
    // Ten lines of context, but never more than a third of the viewport.
    const margin = Math.min(marginFor(rect), visible / 3)
    if (rect.top >= top + margin && rect.bottom <= bottom - margin) return
    const delta = rect.top < top + margin
        ? rect.top - (top + margin)
        : rect.bottom - (bottom - margin)
    if (!scroller) {
        win.scrollBy(0, delta)
        return
    }
    scroller.scrollTop += delta
    // The container itself may be partly off-screen; bring the target into
    // the window as well.
    const after = range.getBoundingClientRect()
    if (after.top < 0 || after.bottom > win.innerHeight)
        scrollWindow(win, after)
}

/** Move the window just enough to show a rect that is outside it. */
function scrollWindow(win: Window, rect: DOMRect): void {
    if (rect.top < 0) win.scrollBy(0, rect.top)
    else if (rect.bottom > win.innerHeight)
        win.scrollBy(0, rect.bottom - win.innerHeight)
}

/** Reveal the selection's focus endpoint: the caret in normal mode, the
 * moving end in visual mode. A visual selection can span the whole viewport,
 * so its bounding box would not name the line that moved. */
export function revealCaret(e: HTMLElement): void {
    const selection = e.ownerDocument.getSelection()
    if (!selection?.focusNode || !e.contains(selection.focusNode)) return
    const range = e.ownerDocument.createRange()
    range.setStart(selection.focusNode, selection.focusOffset)
    range.collapse(true)
    revealRange(e, range)
}

/** Reveal a whole selection, used for a search match. */
export function revealSelection(e: HTMLElement): void {
    const selection = e.ownerDocument.getSelection()
    if (!selection?.rangeCount) return
    revealRange(e, selection.getRangeAt(0))
}
