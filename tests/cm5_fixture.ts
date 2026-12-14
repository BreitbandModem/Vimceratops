/**
 * The minimal CodeMirror 5 instance double used by the CM5 bridge, adapter and
 * resolver tests. It reproduces the parts of the CM5 API the bridge touches:
 * the wrapper's `CodeMirror` expando, offset/position conversion, selection,
 * `replaceRange` with an undo stack, and `changeGeneration`.
 *
 * The hidden textarea is rendered as the real CM5 DOM shape (inside a
 * `.CodeMirror` wrapper) but deliberately keeps the empty/selection-only value
 * CM5's `TextareaInput.reset()` gives it, so a test cannot accidentally treat
 * the input field as the document.
 */

interface FakeDocPos {
    line: number
    ch: number
}

interface CM5Snapshot {
    text: string
    anchor: number
    head: number
    generation: number
}

export interface FakeCM5 {
    text: string
    anchor: number
    head: number
    readOnly: boolean
    /** Simulate a build whose `replaceRange` does nothing. */
    rejectChanges: boolean
    focused: boolean
    focusCount: number
    scrollOffsets: number[]
    /** How many times the document was serialised through `getValue()`. */
    docReads: number
    /** How many edits the instance applied. */
    changes: number
    root: HTMLElement
    input: HTMLElement
    cm: any
    reset(text: string, anchor?: number, head?: number): void
    /** Remove (or restore) the wrapper expando the bridge discovers. */
    expose(on: boolean): void
}

export function makeFakeCM5(
    inputStyle: "textarea" | "contenteditable" = "textarea",
): FakeCM5 {
    document.body.innerHTML =
        '<div class="CodeMirror" id="cm5-root">' +
        (inputStyle === "textarea"
            ? '<textarea id="cm5-input" aria-label="HTML Code Editor"></textarea>'
            : '<div id="cm5-input" contenteditable="true"></div>') +
        "</div>"
    const root = document.getElementById("cm5-root") as HTMLElement
    const input = document.getElementById("cm5-input") as HTMLElement

    let generation = 1

    const state: FakeCM5 = {
        text: "",
        anchor: 0,
        head: 0,
        readOnly: false,
        rejectChanges: false,
        focused: false,
        focusCount: 0,
        scrollOffsets: [],
        docReads: 0,
        changes: 0,
        root,
        input,
        cm: null,
        reset,
        expose,
    }

    let undoStack: CM5Snapshot[] = []
    let redoStack: CM5Snapshot[] = []

    function clamp(offset: number): number {
        return Math.max(0, Math.min(offset, state.text.length))
    }

    function lines(): string[] {
        return state.text.split("\n")
    }

    function posFromIndex(offset: number): FakeDocPos {
        const ls = lines()
        const clamped = clamp(offset)
        let line = 0
        let start = 0
        while (line + 1 < ls.length && start + ls[line].length + 1 <= clamped) {
            start += ls[line].length + 1
            line++
        }
        return { line, ch: Math.max(0, Math.min(clamped - start, ls[line].length)) }
    }

    function indexFromPos(pos: FakeDocPos): number {
        const ls = lines()
        const line = Math.max(0, Math.min(pos.line, ls.length - 1))
        let start = 0
        for (let index = 0; index < line; index++) start += ls[index].length + 1
        const ch = Math.max(0, Math.min(pos.ch, ls[line].length))
        return start + ch
    }

    function snapshot(): CM5Snapshot {
        return {
            text: state.text,
            anchor: state.anchor,
            head: state.head,
            generation,
        }
    }

    function cursor(where?: string): FakeDocPos {
        const offset = where === "anchor" ? state.anchor : state.head
        return posFromIndex(offset)
    }

    const cm: any = {
        getWrapperElement: () => root,
        getInputField: () => input,
        getValue: () => {
            state.docReads++
            return state.text
        },
        getCursor: (where?: string) => cursor(where),
        getSelection: () => {
            const from = Math.min(state.anchor, state.head)
            const to = Math.max(state.anchor, state.head)
            return state.text.slice(from, to)
        },
        listSelections: () => [{
            anchor: cursor("anchor"),
            head: cursor("head"),
        }],
        indexFromPos,
        posFromIndex,
        setSelection(anchor: FakeDocPos, head?: FakeDocPos): void {
            state.anchor = clamp(indexFromPos(anchor))
            state.head = clamp(indexFromPos(head ?? anchor))
        },
        replaceRange(
            text: string,
            from: FakeDocPos,
            to?: FakeDocPos,
            _origin?: string,
        ): void {
            if (state.rejectChanges) return
            undoStack.push(snapshot())
            redoStack = []
            const start = indexFromPos(from)
            const end = to ? indexFromPos(to) : start
            state.text =
                state.text.slice(0, start) + text + state.text.slice(end)
            state.anchor = state.head = start + text.length
            state.changes++
            generation++
        },
        getDoc: () => ({
            changeGeneration: () => generation,
        }),
        getOption: (name: string) => name === "readOnly" ? state.readOnly : undefined,
        focus(): void {
            state.focused = true
            state.focusCount++
        },
        scrollIntoView(pos: FakeDocPos): void {
            state.scrollOffsets.push(indexFromPos(pos))
        },
        undo(): void {
            const previous = undoStack.pop()
            if (!previous) return
            redoStack.push(snapshot())
            state.text = previous.text
            state.anchor = clamp(previous.anchor)
            state.head = clamp(previous.head)
            generation++
        },
        redo(): void {
            const next = redoStack.pop()
            if (!next) return
            undoStack.push(snapshot())
            state.text = next.text
            state.anchor = clamp(next.anchor)
            state.head = clamp(next.head)
            generation++
        },
    }

    state.cm = cm

    function reset(text: string, anchor = 0, head = anchor): void {
        state.text = text
        state.anchor = clamp(anchor)
        state.head = clamp(head)
        undoStack = []
        redoStack = []
        generation = 1
    }

    function expose(on: boolean): void {
        if (on) (root as any).CodeMirror = cm
        else delete (root as any).CodeMirror
    }

    expose(true)
    return state
}
