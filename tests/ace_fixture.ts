/** The minimal Ace session/document/selection double used by the Ace surface
 * and adapter tests. The driver's compiled page bridge reads `container.env`;
 * this supplies just enough of Ace for a string document. */
export interface FakeAce {
    text: string
    anchor: number
    head: number
    backwards: boolean
    focused: boolean
    reveals: number[]
    container: HTMLElement
    element: HTMLTextAreaElement
    editor: any
}

export function indexToPosition(
    text: string,
    index: number,
): { row: number; column: number } {
    const clamped = Math.max(0, Math.min(index, text.length))
    const before = text.slice(0, clamped)
    const row = before.split("\n").length - 1
    const column = clamped - (before.lastIndexOf("\n") + 1)
    return { row, column }
}

export function positionToIndex(
    text: string,
    position: { row: number; column: number },
): number {
    const lines = text.split("\n")
    const row = Math.max(0, Math.min(position.row, lines.length - 1))
    let index = 0
    for (let i = 0; i < row; i++) index += lines[i].length + 1
    return Math.min(index + Math.max(0, position.column), text.length)
}

export function makeFakeAce(): FakeAce {
    document.body.innerHTML =
        '<div class="ace_editor"><textarea id="ace"></textarea></div>'
    const container = document.querySelector(".ace_editor") as HTMLElement
    const element = document.getElementById("ace") as HTMLTextAreaElement
    const state: FakeAce = {
        text: "",
        anchor: 0,
        head: 0,
        backwards: false,
        focused: false,
        reveals: [],
        container,
        element,
        editor: null,
    }
    const documentDouble = {
        positionToIndex: (position: { row: number; column: number }) =>
            positionToIndex(state.text, position),
        indexToPosition: (index: number) => indexToPosition(state.text, index),
    }
    const selection = {
        getRange: () => ({
            start: indexToPosition(
                state.text,
                state.backwards ? state.head : state.anchor,
            ),
            end: indexToPosition(
                state.text,
                state.backwards ? state.anchor : state.head,
            ),
        }),
        isBackwards: () => state.backwards,
        setSelectionRange: (
            range: {
                start: { row: number; column: number }
                end: { row: number; column: number }
            },
            backwards: boolean,
        ) => {
            const start = positionToIndex(state.text, range.start)
            const end = positionToIndex(state.text, range.end)
            state.backwards = !!backwards
            state.anchor = backwards ? end : start
            state.head = backwards ? start : end
        },
    }
    const session = {
        getValue: () => state.text,
        getSelection: () => selection,
        getDocument: () => documentDouble,
        getUseWrapMode: () => false,
        replace: (
            range: {
                start: { row: number; column: number }
                end: { row: number; column: number }
            },
            text: string,
        ) => {
            const from = positionToIndex(state.text, range.start)
            const to = positionToIndex(state.text, range.end)
            state.text =
                state.text.slice(0, from) + text + state.text.slice(to)
        },
        getUndoManager: () => ({
            undo: () => false,
            redo: () => false,
            startNewGroup: () => {},
        }),
    }
    const editor = {
        container,
        session,
        focus: () => {
            state.focused = true
        },
        renderer: {
            scrollCursorIntoView: (position: { row: number; column: number }) => {
                state.reveals.push(positionToIndex(state.text, position))
            },
        },
    }
    ;(container as any).env = { editor }
    state.editor = editor
    return state
}
