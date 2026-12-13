/**
 * FlatSurface against real jsdom input/textarea elements, plus the pieces
 * only this driver can honestly exercise: key-only refusal through the real
 * site policies, the absorbed applyToElem retyping, ordered selection
 * mapping, and the manual splice when execCommand declines.
 *
 * jsdom has no editing commands, so a local execCommand supplies insertText
 * and a value/selection history for undo/redo. Only this file installs it;
 * tests/test_helpers.ts keeps its simpler shim for the engine suites.
 */
import {
    FlatSurface,
    flatSurfaceFor,
} from "../src/vim/surface/drivers/flat"
import { FlatSurfaceProbe } from "../src/vim/surface/testing/driver_probes"
import { runSurfaceConformance, runWriteConformance } from "./surface_conformance"

interface ResolvedState {
    value: string
    start: number
    end: number
    direction: "forward" | "backward" | "none"
}

/** A focused textarea with a fresh surface and probe. */
function make(): { surface: FlatSurface; probe: FlatSurfaceProbe } {
    document.body.innerHTML = '<textarea id="editor"></textarea>'
    const element = document.getElementById("editor") as HTMLTextAreaElement
    element.value = ""
    element.focus()
    const surface = new FlatSurface(element)
    return { surface, probe: new FlatSurfaceProbe(surface) }
}

runSurfaceConformance("FlatSurface", () => make())
// The flat driver keeps no ledger: the browser owns undo, so the
// history-grouping conformance is modelled by FakeSurface instead.
runWriteConformance("FlatSurface", () => make(), { history: false })

function installFlatExecCommand(doc: Document = document): jest.Mock {
    const undoStack: ResolvedState[] = []
    const redoStack: ResolvedState[] = []
    const activeField = (): HTMLInputElement | HTMLTextAreaElement | null => {
        const active = doc.activeElement
        if (
            active instanceof doc.defaultView.HTMLInputElement ||
            active instanceof doc.defaultView.HTMLTextAreaElement
        ) {
            return active
        }
        return null
    }
    const capture = (
        field: HTMLInputElement | HTMLTextAreaElement,
    ): ResolvedState => ({
        value: field.value,
        start: field.selectionStart ?? 0,
        end: field.selectionEnd ?? 0,
        direction: (field.selectionDirection ?? "none") as
            | "forward"
            | "backward"
            | "none",
    })
    const restore = (
        field: HTMLInputElement | HTMLTextAreaElement,
        state: ResolvedState,
    ): void => {
        field.value = state.value
        field.setSelectionRange(
            Math.min(state.start, state.end),
            Math.max(state.start, state.end),
            state.direction,
        )
    }
    const mock = jest.fn((command: string, _showUI?: boolean, value = "") => {
        const field = activeField()
        if (!field) return false
        if (command === "insertText" || command === "delete") {
            const insert = command === "delete" ? "" : value
            const start = field.selectionStart ?? 0
            const end = field.selectionEnd ?? 0
            undoStack.push(capture(field))
            field.value =
                field.value.slice(0, start) + insert + field.value.slice(end)
            const caret = start + insert.length
            field.setSelectionRange(caret, caret)
            redoStack.length = 0
            return true
        }
        if (command === "undo") {
            const state = undoStack.pop()
            if (!state) return false
            redoStack.push(capture(field))
            restore(field, state)
            return true
        }
        if (command === "redo") {
            const state = redoStack.pop()
            if (!state) return false
            undoStack.push(capture(field))
            restore(field, state)
            return true
        }
        return false
    })
    Object.defineProperty(doc, "execCommand", {
        value: mock,
        configurable: true,
        writable: true,
    })
    return mock
}

beforeEach(() => {
    document.body.innerHTML = ""
    installFlatExecCommand(document)
})

afterEach(() => {
    document.body.innerHTML = ""
})

describe("FlatSurface specifics", () => {
    test("reports the flat capability set verbatim", () => {
        const { surface } = make()

        expect(surface.capabilities).toEqual({
            substrate: "flat",
            freshness: "always",
            identity: "none",
            windowed: false,
            history: "execCommand",
            selectionDirection: true,
            units: true,
            wrapping: false,
            nativeInput: "element",
        })
    })

    test("refuses a code-editor mirror textarea structurally", () => {
        // `.ace_editor` is a code-editor shell: its textarea is an input
        // mirror, not a whole document. The model surface serves a real Ace
        // editor; when it cannot be reached, serving the window from flat
        // would read the wrong text and write edits Ace resyncs away.
        document.body.innerHTML =
            '<div class="ace_editor"><textarea id="ace"></textarea></div>'
        const ace = document.getElementById("ace") as HTMLTextAreaElement
        expect(flatSurfaceFor(ace)).toBeNull()

        const ordinary = document.createElement("textarea")
        document.body.appendChild(ordinary)
        expect(flatSurfaceFor(ordinary)).toBeInstanceOf(FlatSurface)

        const div = document.createElement("div")
        document.body.appendChild(div)
        expect(flatSurfaceFor(div)).toBeNull()
        expect(flatSurfaceFor(null)).toBeNull()
    })

    test("retypes an email input for reads and edits, then restores its type", () => {
        document.body.innerHTML =
            '<input id="mail" type="email" value="123">'
        const element = document.getElementById("mail") as HTMLInputElement
        element.focus()
        const surface = flatSurfaceFor(element) as FlatSurface

        expect(surface.snapshot().text()).toBe("123")
        expect(element.type).toBe("email")

        const result = surface.apply({
            from: 0,
            to: 1,
            text: "",
            select: { anchor: 0 },
        })

        expect(result.applied).toBe(true)
        expect(element.value).toBe("23")
        expect(element.type).toBe("email")
    })

    test("a backward selection maps to anchor/head per caret.ts", () => {
        const { surface } = make()
        const element = document.getElementById("editor") as HTMLTextAreaElement
        element.value = "abcdef"

        expect(surface.setSelection(5, 2)).toBe(true)
        expect(element.selectionStart).toBe(2)
        expect(element.selectionEnd).toBe(5)
        expect(element.selectionDirection).toBe("backward")
        expect(surface.snapshot().selection).toEqual({
            anchor: 5,
            head: 2,
        })
    })

    test("apply falls back to a manual splice and fires input", () => {
        const { surface } = make()
        const element = document.getElementById("editor") as HTMLTextAreaElement
        element.value = "abc"
        surface.setSelection(1)
        const execCommand = installFlatExecCommand(document)
        execCommand.mockReturnValueOnce(false)
        const input = jest.fn()
        element.addEventListener("input", input)

        const result = surface.apply({
            from: 1,
            to: 2,
            text: "XY",
            select: { anchor: 3 },
        })

        expect(result.applied).toBe(true)
        expect(element.value).toBe("aXYc")
        expect(input).toHaveBeenCalledTimes(1)
        expect(surface.snapshot().selection).toEqual({
            anchor: 3,
            head: 3,
        })
    })

    test("undo and redo drive the browser's own command", () => {
        const { surface } = make()
        const element = document.getElementById("editor") as HTMLTextAreaElement
        surface.apply({
            from: 0,
            to: 0,
            text: "a",
            select: { anchor: 1 },
        })
        expect(element.value).toBe("a")

        expect(surface.undo()).toBe(true)
        expect(element.value).toBe("")
        expect(surface.redo()).toBe(true)
        expect(element.value).toBe("a")
    })
})
