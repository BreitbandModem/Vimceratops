/**
 * DomSurface against a real jsdom contenteditable. The shared read
 * conformance exercises the lazy snapshot on the substrate it was designed
 * for; the driver-specific tests pin the block identity, the selection
 * mapping policy and the honest "writes are M3c" stance.
 */
import {
    DomSurface,
    domDriver,
    domSurfaceFor,
} from "../src/vim/surface/drivers/dom"
import { DomSurfaceProbe } from "../src/vim/surface/testing/driver_probes"
import { Offset } from "../src/vim/surface/contract"
import { editorBlocks, editorText, globalOffset, globalPointToDom } from "../src/vim/dom"
import { siteSettleMs } from "../src/vim/sites"
import {
    SurfaceFixture,
    runSurfaceConformance,
    runWriteConformance,
} from "./surface_conformance"
import {
    caretAt,
    installContentEditable,
    removeContentEditable,
    removeExecCommand,
} from "./test_helpers"

/** A contenteditable-aware `execCommand` that also handles a range spanning
 * blocks and text containing newlines (the write conformance's multi-line
 * replace). The shared helper shim only splices within one block, which
 * leaves the cross-block range collapsed on a detached node. */
function installDomExecCommand(doc: Document = document): jest.Mock {
    const editableRoot = (node: Node): HTMLElement | null => {
        const element = node.nodeType === Node.ELEMENT_NODE
            ? node as HTMLElement
            : node.parentElement
        return element?.closest<HTMLElement>('[contenteditable="true"]') ?? null
    }
    const blockOf = (root: HTMLElement, node: Node): HTMLElement | null =>
        editorBlocks(root).find(block => block === node || block.contains(node)) ?? null
    const mock = jest.fn((command: string, _showUI?: boolean, value = "") => {
        if (command !== "insertText" && command !== "delete") return false
        const selection = doc.getSelection()
        if (!selection?.rangeCount) return false
        const range = selection.getRangeAt(0)
        const root = editableRoot(range.startContainer)
        if (!root) return false
        const text = command === "delete" ? "" : value
        const startBlock = blockOf(root, range.startContainer)
        const endBlock = blockOf(root, range.endContainer)
        if (startBlock && startBlock === endBlock && !text.includes("\n")) {
            range.deleteContents()
            if (text) {
                const node = doc.createTextNode(text)
                range.insertNode(node)
                selection.setBaseAndExtent(node, node.length, node, node.length)
            } else {
                selection.collapseToStart()
            }
            return true
        }
        // Block-aware replacement: splice over the whole-editor projection and
        // rebuild one block per logical line.
        const global = editorText(root)
        const from = globalOffset(
            root, global, range.startContainer, range.startOffset,
        ) ?? 0
        const to = globalOffset(
            root, global, range.endContainer, range.endOffset,
        ) ?? from
        const spliced =
            global.text.slice(0, from) + text + global.text.slice(to)
        const lines = spliced.split("\n")
        if (lines.length && lines[lines.length - 1] === "") lines.pop()
        root.replaceChildren(...lines.map((line) => {
            const block = doc.createElement("p")
            block.textContent = line
            return block
        }))
        const after = editorText(root)
        const caret = Math.min(from + text.length, after.text.length)
        const [node, offset] = globalPointToDom(after, caret)
        selection.setBaseAndExtent(node, offset, node, offset)
        return true
    })
    Object.defineProperty(doc, "execCommand", {
        value: mock,
        configurable: true,
        writable: true,
    })
    return mock
}

beforeEach(() => {
    installContentEditable()
    installDomExecCommand()
})

afterEach(() => {
    document.getSelection()?.removeAllRanges()
    removeContentEditable()
    removeExecCommand()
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
        // editorText serialises every block as `text + "\n"`; the contract's
        // plain form drops the final block's separator.
        wholeText: (text) => text.replace(/\n$/, ""),
    }
}

runSurfaceConformance("DomSurface", () => makeDom())
// The driver declares `history: "none"`: undo/redo are the browser's stack
// behind a terminal passthrough, and apply keeps no ledger to group, so the
// harness's undo-history group does not apply to this driver.
runWriteConformance("DomSurface", () => makeDom(), { history: false })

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

    test("plan.kind chooses the native delete fallback", async () => {
        // linewise (dd's hard-break line): the native fallback is `delete`.
        let editor = makeEditor("<p>abc</p>")
        let surface = domSurfaceFor(editor) as DomSurface
        const execCommand = document.execCommand as jest.Mock
        const linewise = surface.apply({
            from: 0,
            to: 3,
            text: "",
            select: { anchor: 0 },
            kind: "linewise",
        })
        if (!linewise.applied) throw new Error(linewise.reason)
        await linewise.settled
        expect(execCommand.mock.calls.map((call) => call[0])).toContain("delete")
        expect(editor.textContent).toBe("")

        // The default replace channel (x/D) falls back to an empty insert.
        editor = makeEditor("<p>abc</p>")
        surface = domSurfaceFor(editor) as DomSurface
        execCommand.mockClear()
        const replaced = surface.apply({
            from: 0,
            to: 3,
            text: "",
            select: { anchor: 0 },
        })
        if (!replaced.applied) throw new Error(replaced.reason)
        await replaced.settled
        expect(
            execCommand.mock.calls.some(
                (call) => call[0] === "insertText" && call[2] === "",
            ),
        ).toBe(true)

        // cc's block channel is the direct native clear, synchronously.
        editor = makeEditor("<p>abc</p>")
        surface = domSurfaceFor(editor) as DomSurface
        execCommand.mockClear()
        const block = surface.apply({
            from: 0,
            to: 3,
            text: "",
            select: { anchor: 0 },
            kind: "block",
        })
        expect(block).toMatchObject({ applied: true })
        if (!block.applied) throw new Error(block.reason)
        expect(block.settled).toBeUndefined()
        expect(editor.textContent).toBe("")
        expect(
            execCommand.mock.calls.some(
                (call) => call[0] === "insertText" && call[2] === "",
            ),
        ).toBe(true)
    })

    test("an async delete restores the change start when the page moves the caret", async () => {
        const editor = makeEditor("<p>abc</p>")
        const text = editor.querySelector("p")!.firstChild as Text
        caretAt(text, 0)
        // A Slack-like page deletes through its own handler, then lands the
        // caret at the end of the emptied run.
        editor.addEventListener("keydown", (event) => {
            if ((event as KeyboardEvent).key !== "Backspace") return
            const selection = document.getSelection() as Selection
            if (!selection.rangeCount) return
            selection.getRangeAt(0).deleteContents()
            const block = editor.querySelector("p") as HTMLElement
            const range = document.createRange()
            range.selectNodeContents(block)
            range.collapse(false)
            selection.removeAllRanges()
            selection.addRange(range)
            event.preventDefault()
        })
        const surface = domSurfaceFor(editor) as DomSurface

        const result = surface.apply({
            from: 0,
            to: 2,
            text: "",
            select: { anchor: 0 },
        })
        if (!result.applied) throw new Error(result.reason)
        await result.settled
        // keepChangeCaret restores one task after the deletion.
        await new Promise<void>((resolve) => setTimeout(resolve, 5))

        expect(surface.snapshot().selection).toEqual({ anchor: 0, head: 0 })
        expect(editor.textContent).toBe("c")
    })

    test("a site settle window drives the settled promise", async () => {
        document.body.innerHTML =
            '<div data-block-id="a"><div contenteditable="true" id="editor">' +
            "<p>abc</p></div></div>"
        const editor = document.getElementById("editor") as HTMLElement
        const text = editor.querySelector("p")!.firstChild as Text
        caretAt(text, 0)
        // The Notion policy's settle window is what the driver passes to
        // deleteRichSelection, where it is the timeout guard for the
        // mutation-observed wait.
        expect(siteSettleMs(editor)).toBe(80)

        let committed = false
        editor.addEventListener("keydown", (event) => {
            if ((event as KeyboardEvent).key !== "Backspace") return
            event.preventDefault()
            if (committed) return
            committed = true
            // Commit on a later task, inside the settle window.
            setTimeout(() => {
                const selection = document.getSelection() as Selection
                if (!selection.rangeCount) return
                selection.getRangeAt(0).deleteContents()
            }, 30)
        })
        const surface = domSurfaceFor(editor) as DomSurface

        const started = Date.now()
        const result = surface.apply({
            from: 0,
            to: 1,
            text: "",
            select: { anchor: 0 },
        })
        if (!result.applied) throw new Error(result.reason)
        expect(result.settled).toBeInstanceOf(Promise)
        await result.settled
        expect(committed).toBe(true)
        expect(Date.now() - started).toBeGreaterThanOrEqual(20)
        await new Promise<void>((resolve) => setTimeout(resolve, 5))
        expect(editor.textContent).toBe("bc")
    })

    test("stale and rejected plans leave the DOM untouched", () => {
        const editor = makeEditor("<p>abc</p>")
        const text = editor.querySelector("p")!.firstChild as Text
        caretAt(text, 1)
        const surface = domSurfaceFor(editor) as DomSurface
        const probe = new DomSurfaceProbe(surface)
        const html = editor.innerHTML
        const before = surface.snapshot().selection
        const version = probe.version()

        expect(
            surface.apply(
                { from: 0, to: 1, text: "X", select: { anchor: 1 } },
                version + 1,
            ),
        ).toEqual({ applied: false, reason: "stale" })
        expect(
            surface.apply({ from: 0, to: 999, text: "X", select: { anchor: 0 } }),
        ).toEqual({ applied: false, reason: "rejected" })
        expect(
            surface.apply({ from: 0, to: 1, text: "", select: { anchor: 999 } }),
        ).toEqual({ applied: false, reason: "rejected" })

        expect(editor.innerHTML).toBe(html)
        expect(surface.snapshot().selection).toEqual(before)
        expect(probe.version()).toBe(version)
    })

    test("undo and redo stay the native terminal passthrough", () => {
        const editor = makeEditor("<p>abc</p>")
        const surface = domSurfaceFor(editor) as DomSurface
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
        expect(surface.transaction("noop", () => 42)).toBe(42)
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
