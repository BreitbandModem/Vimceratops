/**
 * DomSurface against a real jsdom contenteditable. The shared read
 * conformance exercises the lazy snapshot on the substrate it was designed
 * for; the driver-specific tests pin the block identity, the selection
 * mapping policy and the honest "writes are M3c" stance.
 */
import {
    DomSurface,
    DomSurfaceProbe,
    domDriver,
    domSurfaceFor,
} from "../src/vim/surface/drivers/dom"
import { Offset } from "../src/vim/surface/contract"
import { editorText, globalPointToDom } from "../src/vim/dom"
import { SurfaceFixture, runSurfaceConformance } from "./surface_conformance"
import {
    caretAt,
    installContentEditable,
    removeContentEditable,
} from "./test_helpers"

beforeEach(() => {
    installContentEditable()
})

afterEach(() => {
    document.getSelection()?.removeAllRanges()
    removeContentEditable()
    delete (document as any).execCommand
    document.body.innerHTML = ""
})

/** An editor with a caret inside its first block, ready for DomSurface.create. */
function makeEditor(markup = "<p></p>"): HTMLElement {
    document.body.innerHTML =
        `<div contenteditable="true" id="editor">${markup}</div>`
    const editor = document.getElementById("editor") as HTMLElement
    const first = editor.querySelector("p") ?? editor
    caretAt(first.firstChild ?? first, 0)
    return editor
}

function place(
    editor: HTMLElement,
    anchor: Offset,
    head: Offset,
): void {
    const global = editorText(editor)
    const clamp = (offset: Offset): Offset =>
        Math.max(0, Math.min(offset, global.text.length))
    const [anchorNode, anchorOffset] = globalPointToDom(global, clamp(anchor))
    const [headNode, headOffset] = globalPointToDom(global, clamp(head))
    const selection = document.getSelection()
    if (!selection) return
    selection.setBaseAndExtent(
        anchorNode ?? editor,
        anchorOffset,
        headNode ?? editor,
        headOffset,
    )
}

/** Build one block per logical line. editorText serialises each block as
 * `text + "\n"`, so a seed ending in a newline drops the otherwise empty
 * final block rather than adding a second newline. */
function seedDom(
    editor: HTMLElement,
    text: string,
    selection: { anchor: Offset; head?: Offset } = { anchor: 0 },
): void {
    const lines = text.split("\n")
    if (text.endsWith("\n")) lines.pop()
    if (lines.length === 0) lines.push("")
    editor.replaceChildren(
        ...lines.map((line) => {
            const block = editor.ownerDocument.createElement("p")
            block.textContent = line
            return block
        }),
    )
    place(editor, selection.anchor, selection.head ?? selection.anchor)
}

function makeDom(): SurfaceFixture {
    const editor = makeEditor()
    const surface = domSurfaceFor(editor) as DomSurface
    return {
        surface,
        probe: new DomSurfaceProbe(surface),
        seed: (text, selection) => seedDom(editor, text, selection),
    }
}

runSurfaceConformance("DomSurface", () => makeDom())

describe("DomSurface specifics", () => {
    test("reports the dom capability set verbatim", () => {
        const { surface } = makeDom()

        expect(surface.capabilities).toEqual({
            substrate: "dom",
            freshness: "always",
            identity: "none",
            windowed: false,
            history: "none",
            selectionDirection: true,
            units: true,
            wrapping: false,
            nativeInput: "element",
        })
    })

    test("a multi-block caretBlock carries the block element and lazy extent", () => {
        const editor = makeEditor("<p>alpha</p><p>beta</p>")
        const [first, second] = Array.from(editor.querySelectorAll("p"))
        caretAt(second.firstChild as Text, 2)
        const surface = domSurfaceFor(editor) as DomSurface
        const probe = new DomSurfaceProbe(surface)

        const snapshot = surface.snapshot()
        expect(snapshot.caretBlock.id).toBe(second)
        expect(snapshot.caretBlock.text).toBe("beta")
        expect(snapshot.caretBlock.caret).toBe(2)
        // text/caret/id are eager; the whole-editor projection is not.
        expect(probe.computeCounts().text).toBe(0)

        expect(snapshot.caretBlock.from).toBe(6)
        expect(snapshot.caretBlock.to).toBe(10)
        expect(probe.computeCounts().text).toBe(0)

        expect(snapshot.text()).toBe("alpha\nbeta\n")
        expect(probe.computeCounts().text).toBe(1)
        snapshot.text()
        expect(probe.computeCounts().text).toBe(1)
        expect(first).toBe(editor.querySelector("p"))
    })

    test("setSelection round-trips whole-editor offsets through the DOM", () => {
        const editor = makeEditor("<p>alpha</p><p>beta</p>")
        const [first, second] = Array.from(editor.querySelectorAll("p"))
        const surface = domSurfaceFor(editor) as DomSurface

        expect(surface.setSelection(9, 1)).toBe(true)
        expect(surface.snapshot().selection).toEqual({ anchor: 9, head: 1 })

        expect(surface.setSelection(1, 9)).toBe(true)
        expect(surface.snapshot().selection).toEqual({ anchor: 1, head: 9 })
        const selection = document.getSelection() as Selection
        expect(selection.anchorNode).toBe(first.firstChild)
        expect(selection.anchorOffset).toBe(1)
        expect(selection.focusNode).toBe(second.firstChild)
        expect(selection.focusOffset).toBe(3)

        expect(surface.setSelection(-1)).toBe(false)
        expect(surface.setSelection(0, 99)).toBe(false)
    })

    test("setCaretInBlock places a block-local offset without a whole-doc pass", () => {
        const editor = makeEditor("<p>alpha</p><p>beta</p>")
        const [first] = Array.from(editor.querySelectorAll("p"))
        caretAt(first.firstChild as Text, 1)
        const surface = domSurfaceFor(editor) as DomSurface
        const probe = new DomSurfaceProbe(surface)

        const snapshot = surface.snapshot()
        const id = snapshot.caretBlock.id
        expect(surface.setCaretInBlock?.(id, 4)).toBe(true)

        const selection = document.getSelection() as Selection
        expect(selection.focusNode).toBe(first.firstChild)
        expect(selection.focusOffset).toBe(4)
        expect(surface.snapshot().caretBlock).toMatchObject({
            text: "alpha",
            caret: 4,
            from: 0,
            to: 5,
        })
        // create + snapshot read the block twice; the write itself and the
        // moved snapshot do not materialise the whole document.
        expect(probe.computeCounts().text).toBe(0)
    })

    test("an end outside the editor collapses to the mapped caret", () => {
        const editor = makeEditor("<p>alpha</p><p>beta</p>")
        document.body.insertAdjacentHTML(
            "beforeend",
            "<p id='outside'>out</p>",
        )
        const outside = document.getElementById("outside") as HTMLElement
        const second = editor.querySelectorAll("p")[1]
        const selection = document.getSelection() as Selection
        selection.setBaseAndExtent(
            outside.firstChild as Text,
            1,
            second.firstChild as Text,
            2,
        )

        const surface = domSurfaceFor(editor)
        expect(surface).not.toBeNull()
        const snapshot = (surface as DomSurface).snapshot()
        expect(snapshot.caretBlock).toMatchObject({
            text: "beta",
            caret: 2,
            from: 6,
            to: 10,
        })
        expect(snapshot.selection).toEqual({ anchor: 8, head: 8 })
    })

    test("create declines when the caret is outside the editor", () => {
        const editor = makeEditor("<p>alpha</p>")
        document.body.insertAdjacentHTML(
            "beforeend",
            "<p id='outside'>out</p>",
        )
        const outside = document.getElementById("outside") as HTMLElement
        caretAt(outside.firstChild as Text, 1)

        expect(domDriver.matches(editor)).toBe(true)
        expect(domSurfaceFor(editor)).toBeNull()

        const paragraph = document.createElement("p")
        expect(domDriver.matches(paragraph)).toBe(false)
    })

    test("apply is honestly unsupported until M3c; history delegates", () => {
        const editor = makeEditor("<p>abc</p>")
        caretAt((editor.querySelector("p") as HTMLElement).firstChild as Text, 1)
        const surface = domSurfaceFor(editor) as DomSurface

        expect(
            surface.apply({
                from: 0,
                to: 1,
                text: "X",
                select: { anchor: 1 },
            }),
        ).toEqual({ applied: false, reason: "unsupported" })
        expect(surface.transaction("noop", () => 42)).toBe(42)
        expect(editor.innerHTML).toBe("<p>abc</p>")

        // The untouched history lane still falls through to the surface, so
        // undo/redo keep the browser's command it used before this driver.
        const execCommand = jest.fn(() => true)
        Object.defineProperty(document, "execCommand", {
            configurable: true,
            writable: true,
            value: execCommand,
        })
        expect(surface.undo()).toBe(true)
        expect(surface.redo()).toBe(true)
        expect(execCommand.mock.calls.map((call) => call[0])).toEqual([
            "undo",
            "redo",
        ])
    })

    test("focus and the best-effort reveal reach the element", () => {
        const editor = makeEditor("<p>abc</p>")
        const surface = domSurfaceFor(editor) as DomSurface
        const probe = new DomSurfaceProbe(surface)

        surface.focus()
        expect(probe.focused()).toBe(true)
        surface.reveal(2)
        expect(probe.reveals()).toEqual([2])
    })
})
