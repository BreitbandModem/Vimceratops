/**
 * The CodeMirror 6 editing surface: the page's `EditorView`, reached through
 * the page's own objects. CM6 renders only the visible lines into a
 * contenteditable, so the DOM the engine resolves is not the document; this
 * bridge reads and writes `view.state` instead.
 *
 * Access goes through `wrappedJSObject`, never `eval`. Firefox applies the
 * page's Content Security Policy to `window.eval` from a content script, so a
 * strict page throws an EvalError and an eval-built bridge silently declines.
 * The page's own objects expose `window.view`, `EditorView` and CM6's tile
 * expando without evaluating a string.
 *
 * Offsets are UTF-16 code units, which is what both CM6's `Text` and the
 * engine count, so no translation is needed. The bridge remembers the last
 * `Text` object it saw and increments a version when that identity changes;
 * the adapter uses the version to avoid re-reading the whole document for a
 * selection-only command.
 *
 * Discovery is deliberately conservative. The view comes from, in order:
 *
 * 1. an explicitly exposed page handle (`window.view`) that owns the element;
 * 2. `window.EditorView.findFromDOM(root)` when the page exposes the class;
 * 3. CM6's tile back-reference on `.cm-content` (`cmTile.root.view`).
 *
 * The tile is an implementation detail: it stays behind this bridge and a
 * CM6 upgrade that removes it simply falls back to the rich adapter. Every
 * probe failure returns null so the resolver can continue to `RichAdapter`.
 */
import { Offset } from "../vim/snapshot"
import { pageObject, pageRecord } from "./page_realm"

export interface CM6State {
    /** The document text, omitted when the caller already has this version. */
    text?: string
    anchor: Offset
    head: Offset
    /** Identifies the immutable `Text` object; a selection-only transaction
     * keeps the same version. */
    version: number
    readOnly: boolean
}

/** One CM6 editor's page view. Every operation re-resolves the view so a
 * re-rendered editor is picked up without a stale object. */
export class CM6Bridge {
    private lastDoc: any = null
    private versionValue = 0

    private constructor(
        private readonly root: HTMLElement,
        private readonly element: HTMLElement,
        private readonly window: Window & typeof globalThis,
    ) {}

    /** The bridge for an element inside `.cm-editor`, or null when the probe
     * cannot prove a view. */
    static create(
        root: HTMLElement,
        element: HTMLElement,
        win: Window & typeof globalThis,
    ): CM6Bridge | null {
        const bridge = new CM6Bridge(root, element, win)
        return bridge.probe() ? bridge : null
    }

    probe(): boolean {
        return this.view() !== null
    }

    /** Read the document version, selection and read-only flag. The text is
     * included only when `knownVersion` is not the current one. */
    read(knownVersion: number): CM6State | null {
        const view = this.view()
        if (!view) return null
        try {
            const state = view.state
            const document = state.doc
            if (document !== this.lastDoc) {
                this.lastDoc = document
                this.versionValue++
            }
            const selection = state.selection.main
            const data: CM6State = {
                anchor: selection.anchor,
                head: selection.head,
                version: this.versionValue,
                readOnly: !!state.readOnly,
            }
            if (knownVersion !== this.versionValue)
                data.text = document.toString()
            if (
                typeof data.anchor !== "number" ||
                typeof data.head !== "number" ||
                typeof data.readOnly !== "boolean" ||
                (data.text !== undefined && typeof data.text !== "string")
            )
                return null
            return data
        } catch (_) {
            return null
        }
    }

    setSelection(anchor: Offset, head: Offset): boolean {
        const view = this.view()
        if (!view) return false
        try {
            view.dispatch(this.selectionSpec(anchor, head))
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
        const view = this.view()
        if (!view) return false
        try {
            if (from === to && !text) {
                view.dispatch(this.selectionSpec(anchor, head))
                return true
            }
            const spec = pageRecord(this.window)
            const changes = pageRecord(this.window)
            changes.from = from
            changes.to = to
            changes.insert = text
            spec.changes = changes
            spec.selection = this.selectionValue(anchor, head)
            const before = view.state.doc
            view.dispatch(spec)
            // A transaction filter (or a page's custom dispatch) may reject
            // the change. Only report success when the document actually
            // moved.
            return view.state.doc !== before
        } catch (_) {
            return false
        }
    }

    /** A transaction spec owned by the page's realm. Page code cannot read a
     * content-script object's properties, so these records are created with
     * the page's own constructor. */
    private selectionSpec(anchor: Offset, head: Offset): any {
        const spec = pageRecord(this.window)
        spec.selection = this.selectionValue(anchor, head)
        return spec
    }

    private selectionValue(anchor: Offset, head: Offset): any {
        const selection = pageRecord(this.window)
        selection.anchor = anchor
        selection.head = head
        return selection
    }

    undo(): boolean {
        return this.history(false)
    }

    redo(): boolean {
        return this.history(true)
    }

    focus(): void {
        const view = this.view()
        if (!view) return
        try {
            view.focus()
        } catch (_) {
            // A detached view cannot take focus.
        }
    }

    reveal(offset: Offset): void {
        const view = this.view()
        if (!view) return
        try {
            // Re-dispatch the current range with scrollIntoView. The
            // annotation survives an unchanged selection, so this scrolls
            // without moving the caret. If the model caret drifted from the
            // page's main range, reveal the model caret instead.
            const selection = view.state.selection.main
            let anchor = selection.anchor
            let head = selection.head
            if (typeof offset === "number" && head !== offset) {
                anchor = offset
                head = offset
            }
            const spec = this.selectionSpec(anchor, head)
            spec.scrollIntoView = true
            view.dispatch(spec)
        } catch (_) {
            // A transient state object is not worth disturbing the command.
        }
    }

    private history(redo: boolean): boolean {
        const view = this.view()
        if (!view) return false
        try {
            const before = view.state
            const mac = /Mac|iPhone|iPad|iPod/.test(
                pageObject(this.window).navigator?.platform ||
                    pageObject(this.window).navigator?.userAgent ||
                    "",
            )
            // CM6's history keymap has two bindings: Mod-z/Mod-y and, on
            // Linux, Ctrl-Shift-z for redo. Try the platform chord first,
            // then the fallback, and prove a change.
            if (redo) {
                if (mac) {
                    this.chord(view, { key: "z", metaKey: true, shiftKey: true })
                    if (this.changed(before, view.state)) return true
                    this.chord(view, { key: "z", ctrlKey: true, shiftKey: true })
                } else {
                    this.chord(view, { key: "y", ctrlKey: true })
                    if (this.changed(before, view.state)) return true
                    this.chord(view, { key: "z", ctrlKey: true, shiftKey: true })
                    if (this.changed(before, view.state)) return true
                    this.chord(view, { key: "z", metaKey: true, shiftKey: true })
                }
            } else if (mac) {
                this.chord(view, { key: "z", metaKey: true })
                if (this.changed(before, view.state)) return true
                this.chord(view, { key: "z", ctrlKey: true })
            } else {
                this.chord(view, { key: "z", ctrlKey: true })
                if (this.changed(before, view.state)) return true
                this.chord(view, { key: "z", metaKey: true })
            }
            return this.changed(before, view.state)
        } catch (_) {
            return false
        }
    }

    /** Dispatch a synthetic chord at CM6's content DOM, which is where the
     * keymap listener lives. Do not bubble: a page-global Ctrl-Z handler must
     * not see this internal history step. */
    private chord(view: any, init: Record<string, unknown>): void {
        try {
            const KeyboardEventCtor = pageObject(this.window).KeyboardEvent
            const options = pageRecord(this.window)
            options.bubbles = false
            options.cancelable = true
            options.key = init.key
            options.ctrlKey = !!init.ctrlKey
            options.metaKey = !!init.metaKey
            options.shiftKey = !!init.shiftKey
            const event = new KeyboardEventCtor("keydown", options)
            view.contentDOM.dispatchEvent(event)
        } catch (_) {
            // An older page without a page-realm constructor falls through.
        }
    }

    private changed(before: any, after: any): boolean {
        return before.doc !== after.doc ||
            before.selection.main.anchor !== after.selection.main.anchor ||
            before.selection.main.head !== after.selection.main.head
    }

    /** The page's view for this editor, or null when the DOM no longer proves
     * one. */
    private view(): any | null {
        if (!this.root.isConnected || !this.element.isConnected) return null
        try {
            const root = pageObject(this.root)
            const element = pageObject(this.element)
            const win = pageObject(this.window)
            const valid = (candidate: any): boolean => {
                if (!candidate || typeof candidate.dispatch !== "function")
                    return false
                const state = candidate.state
                if (
                    !state ||
                    !state.doc ||
                    typeof state.doc.toString !== "function"
                )
                    return false
                if (!state.selection || !state.selection.main) return false
                if (!candidate.dom || !candidate.contentDOM) return false
                try {
                    return candidate.dom.contains(element)
                } catch (_) {
                    return false
                }
            }

            let candidate = win.view
            if (valid(candidate)) return candidate

            const EditorView = win.EditorView
            if (EditorView && typeof EditorView.findFromDOM === "function") {
                try {
                    candidate = EditorView.findFromDOM(root)
                } catch (_) {
                    candidate = null
                }
                if (valid(candidate)) return candidate
            }

            const content = root.querySelector(".cm-content")
            const tile = content && content.cmTile
            candidate = tile && tile.root && tile.root.view
            if (valid(candidate)) return candidate
        } catch (_) {
            return null
        }
        return null
    }
}
