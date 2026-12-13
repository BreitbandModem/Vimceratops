/**
 * The CodeMirror 6 editing surface: the page's `EditorView`, reached through
 * a page-realm bridge. CM6 renders only the visible lines into a
 * contenteditable, so the DOM the engine resolves is not the document; this
 * bridge reads and writes `view.state` instead.
 *
 * Offsets are UTF-16 code units, which is what both CM6's `Text` and the
 * engine count, so no translation is needed. The bridge keeps one compiled
 * function per window realm and one `WeakMap<Text, number>` in the page
 * realm; the adapter uses the version to avoid re-reading the whole document
 * for a selection-only command.
 *
 * Discovery is deliberately conservative. The view comes from, in order:
 *
 * 1. an explicitly exposed page handle (`window.view`) that owns the element;
 * 2. `window.EditorView.findFromDOM(root)` when the page exposes the class;
 * 3. CM6's tile back-reference on `.cm-content` (`cmTile.root.view`).
 *
 * The tile is an implementation detail: it stays behind this bridge and a
 * CM6 upgrade that removes it simply falls back to the rich adapter. Only
 * primitives cross the boundary, and every probe failure returns null so the
 * resolver can continue to `RichAdapter`.
 */
import { Offset } from "../vim/snapshot"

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

/** Reader shape of a page-realm bridge call. It receives the page elements,
 * so no page text or state is ever interpolated into the eval'd source. */
type PageBridge = (
    root: HTMLElement,
    elem: HTMLElement,
    op: string,
    a?: number,
    b?: number,
    c?: string,
    d?: number,
    e?: number,
) => boolean | string | number | null

/** One compiled bridge per window realm, as in `ace_surface.ts`. */
const pageBridges = new WeakMap<object, PageBridge>()

/** Compile the static bridge once per window. The outer function runs at
 * compile time, so its `versions` WeakMap survives every call; `eval` is
 * reached through `wrappedJSObject`, so the code runs with page privileges
 * and can see `window.view`, `EditorView` and the tile expando, which Xray
 * vision hides. */
function pageBridge(win: Window & typeof globalThis): PageBridge | null {
    const scope = (win as any).wrappedJSObject ?? win
    const cached = pageBridges.get(scope)
    if (cached) return cached
    const evalInPage = scope.eval
    if (typeof evalInPage !== "function") return null
    try {
        const bridge = evalInPage(`(function () {
            var versions = new WeakMap()
            var nextVersion = 1

            function versionOf(doc) {
                var version = versions.get(doc)
                if (version === undefined) {
                    version = nextVersion++
                    versions.set(doc, version)
                }
                return version
            }

            function valid(view, elem) {
                if (!view || typeof view.dispatch !== "function") return false
                var state = view.state
                if (!state || !state.doc || typeof state.doc.toString !== "function")
                    return false
                if (!state.selection || !state.selection.main) return false
                if (!view.dom || !view.contentDOM) return false
                return view.dom.contains(elem)
            }

            function findView(root, elem) {
                var candidate = window.view
                if (valid(candidate, elem)) return candidate
                var EditorView = window.EditorView
                if (EditorView && typeof EditorView.findFromDOM === "function") {
                    try {
                        candidate = EditorView.findFromDOM(root)
                    } catch (_) {
                        candidate = null
                    }
                    if (valid(candidate, elem)) return candidate
                }
                var content = root.querySelector(".cm-content")
                var tile = content && content.cmTile
                candidate = tile && tile.root && tile.root.view
                if (valid(candidate, elem)) return candidate
                return null
            }

            function changed(before, after) {
                return before.doc !== after.doc ||
                    before.selection.main.anchor !== after.selection.main.anchor ||
                    before.selection.main.head !== after.selection.main.head
            }

            function chord(view, init) {
                // Dispatch directly at CM6's content DOM, which is where the
                // keymap listener lives. Do not bubble: a page-global Ctrl-Z
                // handler must not see this internal history step.
                var event = new KeyboardEvent("keydown", {
                    bubbles: false,
                    cancelable: true,
                    key: init.key,
                    ctrlKey: !!init.ctrlKey,
                    metaKey: !!init.metaKey,
                    shiftKey: !!init.shiftKey,
                })
                try {
                    view.contentDOM.dispatchEvent(event)
                } catch (_) {}
            }

            function history(view, redo) {
                var before = view.state
                var mac = /Mac|iPhone|iPad|iPod/.test(
                    navigator.platform || navigator.userAgent || "")
                // CM6's history keymap has two bindings: Mod-z/Mod-y and,
                // on Linux, Ctrl-Shift-z for redo. Try the platform chord
                // first, then the fallback, and prove a change.
                if (redo) {
                    if (mac) {
                        chord(view, { key: "z", metaKey: true, shiftKey: true })
                        if (changed(before, view.state)) return true
                        chord(view, { key: "z", ctrlKey: true, shiftKey: true })
                    } else {
                        chord(view, { key: "y", ctrlKey: true })
                        if (changed(before, view.state)) return true
                        chord(view, { key: "z", ctrlKey: true, shiftKey: true })
                        if (changed(before, view.state)) return true
                        chord(view, { key: "z", metaKey: true, shiftKey: true })
                    }
                } else {
                    if (mac) {
                        chord(view, { key: "z", metaKey: true })
                        if (changed(before, view.state)) return true
                        chord(view, { key: "z", ctrlKey: true })
                    } else {
                        chord(view, { key: "z", ctrlKey: true })
                        if (changed(before, view.state)) return true
                        chord(view, { key: "z", metaKey: true })
                    }
                }
                return changed(before, view.state)
            }

            return function (root, elem, op, a, b, c, d, e) {
                var view = findView(root, elem)
                if (!view) return null
                if (op === "probe") return true

                var state = view.state
                var selection = state.selection.main
                switch (op) {
                    case "state": {
                        var version = versionOf(state.doc)
                        var data = {
                            version: version,
                            anchor: selection.anchor,
                            head: selection.head,
                            readOnly: !!state.readOnly,
                        }
                        if (a !== version) data.text = state.doc.toString()
                        return JSON.stringify(data)
                    }
                    case "setSelection": {
                        var nextHead = b === undefined ? a : b
                        view.dispatch({
                            selection: { anchor: a, head: nextHead },
                        })
                        return true
                    }
                    case "replace": {
                        var anchor = d === undefined ? a : d
                        var head = e === undefined ? anchor : e
                        var insert = c === undefined ? "" : String(c)
                        if (a === b && !insert) return true
                        var beforeDoc = state.doc
                        view.dispatch({
                            changes: {
                                from: a,
                                to: b,
                                insert: insert,
                            },
                            selection: { anchor: anchor, head: head },
                        })
                        // A transaction filter (or a page's custom dispatch)
                        // may reject the change. Only report success when the
                        // document object actually moved.
                        return view.state.doc !== beforeDoc
                    }
                    case "undo":
                        return history(view, false)
                    case "redo":
                        return history(view, true)
                    case "focus":
                        view.focus()
                        return true
                    case "reveal": {
                        // Re-dispatch the current range with scrollIntoView.
                        // The annotation survives an unchanged selection, so
                        // this scrolls without moving the caret. If the model
                        // caret drifted from the page's main range, reveal
                        // the model caret instead.
                        var revealAnchor = selection.anchor
                        var revealHead = selection.head
                        if (typeof a === "number" && revealHead !== a) {
                            revealAnchor = a
                            revealHead = a
                        }
                        view.dispatch({
                            selection: {
                                anchor: revealAnchor,
                                head: revealHead,
                            },
                            scrollIntoView: true,
                        })
                        return true
                    }
                    default:
                        return null
                }
            }
        })()`)
        if (typeof bridge !== "function") return null
        pageBridges.set(scope, bridge)
        return bridge
    } catch (_) {
        return null
    }
}

/** One CM6 editor's page-realm view. */
export class CM6Bridge {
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
        const bridge = pageBridge(win)
        if (!bridge) return null
        let probe: boolean | string | number | null = null
        try {
            probe = bridge(root, element, "probe")
        } catch (_) {
            return null
        }
        if (probe !== true) return null
        return new CM6Bridge(root, element, win)
    }

    /** Read the document version, selection and read-only flag. The text is
     * included only when `knownVersion` is not the current one. */
    read(knownVersion: number): CM6State | null {
        const raw = this.call("state", knownVersion)
        if (typeof raw !== "string") return null
        try {
            const data = JSON.parse(raw)
            if (
                !data ||
                typeof data.version !== "number" ||
                typeof data.anchor !== "number" ||
                typeof data.head !== "number" ||
                typeof data.readOnly !== "boolean" ||
                (data.text !== undefined && typeof data.text !== "string")
            )
                return null
            return data as CM6State
        } catch (_) {
            return null
        }
    }

    setSelection(anchor: Offset, head: Offset): boolean {
        return this.call("setSelection", anchor, head) === true
    }

    replace(
        from: Offset,
        to: Offset,
        text: string,
        anchor: Offset,
        head: Offset,
    ): boolean {
        return this.call("replace", from, to, text, anchor, head) === true
    }

    undo(): boolean {
        return this.call("undo") === true
    }

    redo(): boolean {
        return this.call("redo") === true
    }

    focus(): void {
        this.call("focus")
    }

    reveal(offset: Offset): void {
        this.call("reveal", offset)
    }

    private call(
        op: string,
        a?: number,
        b?: number,
        c?: string,
        d?: number,
        e?: number,
    ): boolean | string | number | null {
        if (!this.root.isConnected || !this.element.isConnected) return null
        const bridge = pageBridge(this.window)
        if (!bridge) return null
        try {
            return bridge(this.root, this.element, op, a, b, c, d, e)
        } catch (_) {
            return null
        }
    }
}
