/**
 * The CodeMirror 5 editing surface: the page's `CodeMirror` instance, reached
 * through the wrapper element's expando.
 *
 * CM5 renders the visible lines into a `.CodeMirror` wrapper and mirrors the
 * focus/selection into a hidden textarea (or contenteditable). That input
 * field is not the document: `TextareaInput.reset()` puts either the current
 * selection or nothing into it, and `poll()` only treats its value as typed
 * text. Flat-editing that field therefore edits a phantom document and cannot
 * move CM5's caret. The real document and selection live on the instance;
 * CM5 assigns `display.wrapper.CodeMirror = cm`, so the wrapper exposes it.
 *
 * Access goes through `wrappedJSObject`, never `eval`, for the same CSP reason
 * as the CM6 bridge. The bridge re-resolves the expando on every operation so
 * a recreated editor is picked up without a stale handle, and reads the
 * document only when CM5's change generation moved.
 *
 * Selection and ranges cross the bridge as UTF-16 offsets (what both CM5's
 * `indexFromPos`/`posFromIndex` and the engine count). `posFromIndex` returns
 * a page-realm `Pos`, so no content-script object is handed to CM5.
 */
import { Offset } from "../vim/snapshot"
import { pageObject } from "./page_realm"

export interface CM5State {
    /** A logical number identifying the document text. Unknown builds use
     * NaN, which never matches a cached version, so the text is re-read. */
    version: number
    /** The document text, omitted when the caller already has this version. */
    text?: string
    anchor: Offset
    head: Offset
    readOnly: boolean
}

/** One CodeMirror 5 editor's page instance. Every operation re-resolves the
 * wrapper expando so a re-rendered editor is picked up without a stale
 * object. */
export class CM5Bridge {
    private constructor(
        private readonly element: HTMLElement,
        private readonly window: Window & typeof globalThis,
    ) {}

    /** The bridge for an element inside `.CodeMirror`, or null when the probe
     * cannot prove a CM5 instance. */
    static create(
        root: HTMLElement,
        element: HTMLElement,
        win: Window & typeof globalThis,
    ): CM5Bridge | null {
        if (!root || !root.contains(element)) return null
        const bridge = new CM5Bridge(element, win)
        return bridge.probe() ? bridge : null
    }

    probe(): boolean {
        return this.view() !== null
    }

    /** Read the document version, selection and read-only flag. The text is
     * included only when `knownVersion` is not the current one. */
    read(knownVersion: number): CM5State | null {
        const cm = this.view()
        if (!cm) return null
        try {
            const anchor = cm.indexFromPos(cm.getCursor("anchor"))
            const head = cm.indexFromPos(cm.getCursor("head"))
            const version = this.generation(cm)
            const readOnly = !!cm.getOption("readOnly")
            if (
                typeof anchor !== "number" ||
                typeof head !== "number" ||
                typeof readOnly !== "boolean"
            )
                return null
            const state: CM5State = {
                version: version ?? NaN,
                anchor,
                head,
                readOnly,
            }
            if (state.version !== knownVersion) state.text = cm.getValue()
            return state
        } catch (_) {
            return null
        }
    }

    setSelection(anchor: Offset, head: Offset): boolean {
        const cm = this.view()
        if (!cm) return false
        try {
            cm.setSelection(cm.posFromIndex(anchor), cm.posFromIndex(head))
            return true
        } catch (_) {
            return false
        }
    }

    replace(
        from: Offset,
        to: Offset,
        text: string,
        anchor: Offset,
        head: Offset,
    ): boolean {
        const cm = this.view()
        if (!cm) return false
        try {
            if (from === to && !text) {
                cm.setSelection(cm.posFromIndex(anchor), cm.posFromIndex(head))
                return true
            }
            const before = this.generation(cm)
            cm.replaceRange(
                text,
                cm.posFromIndex(from),
                cm.posFromIndex(to),
                "vimceratops",
            )
            // A beforeChange handler may cancel the edit. Only report success
            // when the document actually moved.
            if (before !== null && this.generation(cm) === before)
                return false
            cm.setSelection(cm.posFromIndex(anchor), cm.posFromIndex(head))
            return true
        } catch (_) {
            return false
        }
    }

    undo(): boolean {
        return this.history(false)
    }

    redo(): boolean {
        return this.history(true)
    }

    focus(): void {
        const cm = this.view()
        if (!cm) return
        try {
            cm.focus()
        } catch (_) {
            // A detached instance cannot take focus.
        }
    }

    reveal(offset: Offset): void {
        const cm = this.view()
        if (!cm) return
        try {
            cm.scrollIntoView(cm.posFromIndex(offset), 40)
        } catch (_) {
            // A transient instance is not worth disturbing the command.
        }
    }

    private history(redo: boolean): boolean {
        const cm = this.view()
        if (!cm) return false
        try {
            const before = this.snapshot(cm)
            if (redo) cm.redo()
            else cm.undo()
            const after = this.snapshot(cm)
            return before.version !== after.version ||
                before.anchor !== after.anchor ||
                before.head !== after.head
        } catch (_) {
            return false
        }
    }

    private snapshot(cm: any): {
        version: number
        anchor: Offset
        head: Offset
    } {
        return {
            version: this.generation(cm) ?? NaN,
            anchor: cm.indexFromPos(cm.getCursor("anchor")),
            head: cm.indexFromPos(cm.getCursor("head")),
        }
    }

    /** CM5 keeps change generations on the Doc, reached through `getDoc()`
     * (or the instance's `doc` property). Unknown builds return null, which
     * makes every read carry the text. */
    private generation(cm: any): number | null {
        try {
            const doc = typeof cm.getDoc === "function" ? cm.getDoc() : cm.doc
            if (doc && typeof doc.changeGeneration === "function") {
                const generation = doc.changeGeneration()
                return typeof generation === "number" ? generation : null
            }
        } catch (_) {
            // Fall through to no version.
        }
        return null
    }

    /** The page's CM5 instance for this editor, or null when the DOM no
     * longer proves one. The wrapper is re-resolved from the element so a page
     * that replaces the wrapper while reusing the input is picked up. */
    private view(): any | null {
        if (!this.element.isConnected) return null
        try {
            const wrapper = this.element.closest(
                ".CodeMirror",
            ) as HTMLElement | null
            if (!wrapper || !wrapper.isConnected) return null
            const root = pageObject(wrapper)
            const candidate = pageObject(root?.CodeMirror)
            if (!candidate) return null
            for (const method of [
                "getValue",
                "getCursor",
                "indexFromPos",
                "posFromIndex",
                "setSelection",
                "replaceRange",
            ]) {
                if (typeof candidate[method] !== "function") return null
            }
            if (typeof candidate.getWrapperElement === "function") {
                const wrapper = pageObject(candidate.getWrapperElement())
                if (wrapper && wrapper !== root) return null
            }
            return candidate
        } catch (_) {
            return null
        }
    }
}
