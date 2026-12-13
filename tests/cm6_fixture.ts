/**
 * The minimal CodeMirror 6 view double used by the CM6 bridge and adapter
 * tests. The bridge resolves `window.view` (or the tile/EditorView fallback)
 * in the page realm, so this supplies just enough of `EditorView`,
 * `EditorState`, `Text` and the history keymap handler for a string document.
 *
 * `docReads` counts `Text.toString()` calls: the bridge only reads the
 * document when the caller's version is stale, so the adapter's cache test
 * can assert that a motion never transfers the text again.
 */

interface FakeDoc {
    toString(): string
    length: number
}

interface Snapshot {
    text: string
    anchor: number
    head: number
}

export type FakeExposure = "window" | "tile" | "editorview" | "none"

export interface FakeCM6 {
    text: string
    anchor: number
    head: number
    readOnly: boolean
    /** Simulate a transaction filter that drops document changes. */
    rejectChanges: boolean
    focused: boolean
    /** How many times the page-realm document was serialised. */
    docReads: number
    /** How many transactions the page applied. */
    dispatches: number
    root: HTMLElement
    content: HTMLElement
    view: any
    reset(text: string, anchor?: number, head?: number): void
    /** Replace the discovery channel the probe must use. */
    expose(mode: FakeExposure): void
}

export function makeFakeCM6(): FakeCM6 {
    document.body.innerHTML =
        '<div class="cm-editor"><div class="cm-content" ' +
        'contenteditable="true" id="cm-content"></div></div>'
    const root = document.querySelector(".cm-editor") as HTMLElement
    const content = document.getElementById("cm-content") as HTMLElement

    const state: FakeCM6 = {
        text: "",
        anchor: 0,
        head: 0,
        readOnly: false,
        rejectChanges: false,
        focused: false,
        docReads: 0,
        dispatches: 0,
        root,
        content,
        view: null,
        reset,
        expose,
    }

    let undoStack: Snapshot[] = []
    let redoStack: Snapshot[] = []

    function docFor(text: string): FakeDoc {
        return {
            toString: () => {
                state.docReads++
                return state.text
            },
            length: text.length,
        }
    }

    function clamp(value: number): number {
        return Math.max(0, Math.min(value, state.text.length))
    }

    function snapshot(): Snapshot {
        return {
            text: state.text,
            anchor: state.anchor,
            head: state.head,
        }
    }

    function restore(value: Snapshot): void {
        state.text = value.text
        state.anchor = clamp(value.anchor)
        state.head = clamp(value.head)
        doc = docFor(state.text)
        rebuild()
    }

    let doc = docFor("")

    function rebuild(): void {
        state.view.state = {
            doc,
            selection: {
                main: { anchor: state.anchor, head: state.head },
                ranges: [{ anchor: state.anchor, head: state.head }],
                mainIndex: 0,
            },
            readOnly: state.readOnly,
        }
    }

    function applyChange(change: {
        from: number
        to: number
        insert?: string
    }): void {
        state.text =
            state.text.slice(0, change.from) +
            (change.insert ?? "") +
            state.text.slice(change.to)
    }

    const view = {
        dom: root,
        contentDOM: content,
        get state() {
            return viewState
        },
        set state(value) {
            viewState = value
        },
        dispatch(spec: any) {
            if (!spec) return
            state.dispatches++
            const changes = spec.changes
            if (changes && !state.rejectChanges) {
                undoStack.push(snapshot())
                redoStack = []
                const list = Array.isArray(changes) ? changes.slice() : [changes]
                // Apply from the end so earlier offsets stay valid.
                list.sort((a, b) => b.from - a.from)
                for (const change of list) {
                    applyChange(change)
                    doc = docFor(state.text)
                }
            }
            if (spec.selection) {
                const anchor = spec.selection.anchor ?? spec.selection.head ?? 0
                const head = spec.selection.head ?? anchor
                state.anchor = clamp(anchor)
                state.head = clamp(head)
            } else if (changes && !state.rejectChanges) {
                // Without an explicit selection, CM6 maps the old one through
                // the change; clamping is enough for the tests.
                state.anchor = clamp(state.anchor)
                state.head = clamp(state.head)
            }
            rebuild()
        },
        focus() {
            state.focused = true
        },
    }
    let viewState: any = null
    state.view = view
    rebuild()

    function reset(text: string, anchor = 0, head = anchor): void {
        state.text = text
        state.anchor = clamp(anchor)
        state.head = clamp(head)
        doc = docFor(text)
        undoStack = []
        redoStack = []
        rebuild()
    }

    function history(redo: boolean): boolean {
        if (redo) {
            const next = redoStack.pop()
            if (!next) return false
            undoStack.push(snapshot())
            restore(next)
            return true
        }
        const previous = undoStack.pop()
        if (!previous) return false
        redoStack.push(snapshot())
        restore(previous)
        return true
    }

    // CM6's history keymap runs at the content DOM. A synthetic keydown from
    // the bridge is indistinguishable from the key the extension already
    // declined, so the double handles the same chords the real keymap does.
    content.addEventListener("keydown", (event: KeyboardEvent) => {
        const ctrl = event.ctrlKey
        const meta = event.metaKey
        if (!ctrl && !meta) return
        if (event.key === "z" && !event.shiftKey) {
            event.preventDefault()
            history(false)
            return
        }
        if (
            (event.key === "y" && ctrl) ||
            (event.key === "z" && event.shiftKey)
        ) {
            event.preventDefault()
            history(true)
        }
    })

    function expose(mode: FakeExposure): void {
        delete (window as any).view
        delete (window as any).EditorView
        delete (content as any).cmTile
        if (mode === "window") (window as any).view = view
        if (mode === "tile") (content as any).cmTile = { root: { view } }
        if (mode === "editorview")
            (window as any).EditorView = {
                findFromDOM: () => view,
            }
    }

    expose("window")
    return state
}
