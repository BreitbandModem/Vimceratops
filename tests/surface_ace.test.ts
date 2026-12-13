/**
 * AceSurface against a jsdom page-realm double. Ace itself is a browser
 * component; this file supplies just enough of `container.env.editor` for
 * the driver's compiled bridge to read and write a string document. The
 * read conformance suite runs here so `setCaretInBlock` is pinned on the
 * model substrate too; the real editor and its write channel are covered by
 * the sandbox matrix.
 */
import { AceSurface } from "../src/vim/surface/drivers/ace"
import { Offset } from "../src/vim/surface/contract"
import {
    SurfaceFixture,
    SurfaceProbe,
    runSurfaceConformance,
} from "./surface_conformance"

interface FakeAce {
    text: string
    anchor: Offset
    head: Offset
    backwards: boolean
    focused: boolean
    reveals: Offset[]
    container: HTMLElement
    element: HTMLTextAreaElement
    editor: any
}

function indexToPosition(
    text: string,
    index: number,
): { row: number; column: number } {
    const clamped = Math.max(0, Math.min(index, text.length))
    const before = text.slice(0, clamped)
    const row = before.split("\n").length - 1
    const column = clamped - (before.lastIndexOf("\n") + 1)
    return { row, column }
}

function positionToIndex(
    text: string,
    position: { row: number; column: number },
): number {
    const lines = text.split("\n")
    const row = Math.max(0, Math.min(position.row, lines.length - 1))
    let index = 0
    for (let i = 0; i < row; i++) index += lines[i].length + 1
    return Math.min(index + Math.max(0, position.column), text.length)
}

/** The smallest Ace session/document/selection shape the bridge calls. */
function makeFakeAce(): FakeAce {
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
            range: { start: { row: number; column: number }; end: { row: number; column: number } },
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
            range: { start: { row: number; column: number }; end: { row: number; column: number } },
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

class FakeAceProbe implements SurfaceProbe {
    constructor(
        private readonly surface: AceSurface,
        private readonly fake: FakeAce,
    ) {}

    version(): number {
        return (this.surface as any).versionValue
    }

    undoSteps(): number {
        return 0
    }

    externalMutate(text: string): void {
        this.fake.text = text
        this.fake.anchor = Math.min(this.fake.anchor, text.length)
        this.fake.head = Math.min(this.fake.head, text.length)
        ;(this.surface as any).versionValue++
    }


    focused(): boolean {
        return this.fake.focused
    }

    reveals(): Offset[] {
        return [...this.fake.reveals]
    }

    applyLabels(): string[] {
        return []
    }
}

function makeAce(): SurfaceFixture {
    const fake = makeFakeAce()
    const surface = new AceSurface(
        fake.element,
        fake.container,
        window as Window & typeof globalThis,
    )
    return { surface, probe: new FakeAceProbe(surface, fake) }
}

runSurfaceConformance("AceSurface", () => makeAce())

test("declares the model capability profile", () => {
    const { surface } = makeAce()
    expect(surface.capabilities).toMatchObject({
        substrate: "model",
        identity: "probed",
        history: "editor",
        nativeInput: "hidden",
    })
})
