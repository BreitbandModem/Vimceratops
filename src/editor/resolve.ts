/**
 * Element → adapter resolution.
 *
 * The order mirrors the old driver chain so no substrate silently serves a
 * window it does not own:
 *
 * 1. Ace: a textarea inside `.ace_editor` resolves only when the page-realm
 *    bridge proves the session; otherwise it declines.
 * 2. Rich: a contenteditable whose caret the block model can read. Docs'
 *    accessibility target is contenteditable and runs through this path with
 *    key-only endpoints.
 * 3. Flat: any other input/textarea. A key-only windowed text input declines:
 *    its visible value is not the document, so a flat edit would be wrong.
 *
 * Adapters are per element and cached: a whole-line selection has no text
 * caret on flat/Ace, so the adapter remembers its endpoints between commands.
 * A failed resolution is not cached, so a caret that appears later resolves.
 */
import type { EditorAdapter } from "./contract"
import { isTextInput } from "../editor_utils"
import { AceAdapter } from "./ace"
import { FlatAdapter } from "./flat"
import { RichAdapter } from "./rich"
import { blockCaret } from "../vim/dom/model"
import { isDomEditor } from "../vim/native_selection"
import { siteKeyOnly } from "../vim/sites/policies"

const adapters = new WeakMap<HTMLElement, EditorAdapter>()

export function adapterFor(element: HTMLElement | null | undefined): EditorAdapter | null {
    if (!element) return null
    const cached = adapters.get(element)
    if (cached) return cached
    const adapter = resolve(element)
    if (adapter) adapters.set(element, adapter)
    return adapter
}

function resolve(element: HTMLElement): EditorAdapter | null {
    if (isTextInput(element)) {
        if (element.closest(".ace_editor")) return AceAdapter.for(element)
        if (siteKeyOnly(element)) return null
        return new FlatAdapter(element)
    }
    if (!isDomEditor(element)) return null
    try {
        return blockCaret(element) ? new RichAdapter(element) : null
    } catch (_) {
        return null
    }
}

/** Drop a cached adapter (tests and a re-resolved element). */
export function forgetAdapter(element: HTMLElement): void {
    adapters.delete(element)
}
