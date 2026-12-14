/**
 * Element → adapter resolution.
 *
 * The order mirrors the old driver chain so no substrate silently serves a
 * window it does not own:
 *
 * 1. CodeMirror 5: an input inside `.CodeMirror` resolves only when the
 *    page-realm bridge proves the instance; otherwise it declines. The
 *    hidden textarea is a window, not the document, so it must never fall
 *    through to the flat adapter.
 * 2. Ace: a textarea inside `.ace_editor` resolves only when the page-realm
 *    bridge proves the session; otherwise it declines.
 * 3. CodeMirror 6: a contenteditable inside `.cm-editor` resolves only when
 *    the page-realm probe proves the view; otherwise it falls through to the
 *    rich path.
 * 4. Rich: a contenteditable whose caret the block model can read. Docs'
 *    accessibility target is contenteditable and runs through this path with
 *    key-only endpoints.
 * 5. Flat: any other input/textarea. A key-only windowed text input declines:
 *    its visible value is not the document, so a flat edit would be wrong.
 *
 * Adapters are per element and cached: a whole-line selection has no text
 * caret on flat/Ace/CM6, so the adapter remembers its endpoints between
 * commands. CM6's recycled line targets share the adapter cached for their
 * content host. A failed resolution is not cached, so a caret that appears
 * later resolves.
 */
import type { EditorAdapter } from "./contract"
import { isTextInput } from "../editor_utils"
import { AceAdapter } from "./ace"
import { aceDeclineReason } from "./ace_surface"
import { CM5Adapter } from "./cm5"
import { CM6Adapter } from "./cm6"
import { FlatAdapter } from "./flat"
import { RichAdapter } from "./rich"
import { blockCaret } from "../vim/dom/model"
import { isDomEditor } from "../vim/native_selection"
import { siteKeyOnly } from "../vim/sites/policies"

const adapters = new WeakMap<HTMLElement, EditorAdapter>()

/** Installed by the guest to surface a model editor the bridge could not
 * prove. Silent by default so the adapter layer keeps no console policy. */
let reportResolutionFailure: (element: HTMLElement, reason: string) => void =
    () => undefined

/** Installed by the guest to report each newly resolved adapter, so debug
 * logs can name the model a target loaded. Silent by default. */
let reportAdapter: (element: HTMLElement, adapter: EditorAdapter) => void =
    () => undefined

/** Install (or clear) the debug reporter for an unresolved editor. */
export function setResolutionReporter(
    reporter: ((element: HTMLElement, reason: string) => void) | null,
): void {
    reportResolutionFailure = reporter ?? (() => undefined)
}

/** Install (or clear) the reporter for a newly resolved adapter. */
export function setAdapterReporter(
    reporter: ((element: HTMLElement, adapter: EditorAdapter) => void) | null,
): void {
    reportAdapter = reporter ?? (() => undefined)
}

export function adapterFor(element: HTMLElement | null | undefined): EditorAdapter | null {
    if (!element) return null
    const cached = adapters.get(element)
    if (cached) return cached
    // CM6 recycles rendered line elements while scrolling. Once an adapter is
    // cached for the editor's content host, a new line target reuses it
    // instead of starting with fresh line-selection state.
    const content = codeMirrorContent(element)
    if (content) {
        const shared = adapters.get(content)
        if (shared) {
            adapters.set(element, shared)
            return shared
        }
    }
    const adapter = resolve(element)
    if (adapter) {
        adapters.set(element, adapter)
        if (content && adapter.id === "cm6")
            adapters.set(content, adapter)
        reportAdapter(element, adapter)
    }
    return adapter
}

function resolve(element: HTMLElement): EditorAdapter | null {
    if (inCodeMirror5(element)) {
        const adapter = CM5Adapter.for(element)
        if (!adapter)
            reportResolutionFailure(
                element,
                "CodeMirror 5 instance not reachable",
            )
        return adapter
    }
    if (isTextInput(element)) {
        if (element.closest(".ace_editor")) {
            const adapter = AceAdapter.for(element)
            if (!adapter)
                reportResolutionFailure(
                    element,
                    aceDeclineReason(element) ?? "Ace bridge declined",
                )
            return adapter
        }
        if (siteKeyOnly(element)) {
            reportResolutionFailure(
                element,
                "key-only text input has no document model",
            )
            return null
        }
        return new FlatAdapter(element)
    }
    if (!isDomEditor(element)) {
        reportResolutionFailure(element, "not a DOM editor")
        return null
    }
    // A CM6 document lives in the view's state, not in the virtualised DOM
    // the element belongs to. Try the model probe first; a failed probe
    // falls through to the rich path, so a real CM6 editor is never parsed
    // as ordinary rich text while a readable contenteditable still works.
    const codeMirror = inCodeMirror(element)
    if (codeMirror) {
        const adapter = CM6Adapter.for(element)
        if (adapter) return adapter
    }
    try {
        const rich = blockCaret(element) ? new RichAdapter(element) : null
        if (!rich && codeMirror)
            reportResolutionFailure(element, "CodeMirror view not reachable")
        else if (!rich)
            reportResolutionFailure(
                element,
                "contenteditable caret could not be read",
            )
        return rich
    } catch (error) {
        reportResolutionFailure(
            element,
            "editor resolution failed: " +
                (error instanceof Error ? error.message : String(error)),
        )
        return null
    }
}

function inCodeMirror(element: HTMLElement): boolean {
    try {
        return !!element.closest(".cm-editor")
    } catch (_) {
        return false
    }
}

function inCodeMirror5(element: HTMLElement): boolean {
    try {
        return !!element.closest(".CodeMirror")
    } catch (_) {
        return false
    }
}

/** The stable content host CM6 keeps across line re-renders. */
function codeMirrorContent(element: HTMLElement): HTMLElement | null {
    try {
        return element.closest(".cm-content") as HTMLElement | null
    } catch (_) {
        return null
    }
}

/** Drop a cached adapter (tests and a re-resolved element). */
export function forgetAdapter(element: HTMLElement): void {
    adapters.delete(element)
    const content = codeMirrorContent(element)
    if (content) adapters.delete(content)
}
