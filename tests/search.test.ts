/** Search selection, the prompt-match pin, and revealing matches.
 *
 * The pin covers editors such as Jira's ProseMirror, whose focus handler
 * restores its own selection a task after a prompted search has landed. */
import { editor_search, editor_search_next } from "../src/vim/search"
import { makeFakeCM6 } from "./cm6_fixture"
import {
    caretAt,
    installContentEditable,
    removeContentEditable,
    rich,
} from "./test_helpers"

beforeEach(() => {
    installContentEditable()
})

afterEach(() => {
    removeContentEditable()
    document.body.innerHTML = ""
    delete (Range.prototype as any).getBoundingClientRect
    jest.restoreAllMocks()
})

const selected = (): string => document.getSelection()?.toString() ?? ""

const tick = (): Promise<void> =>
    new Promise(resolve => setTimeout(resolve, 0))

/** Let a pin install its user-input cancels, then cancel it with a key. */
async function stopPin(): Promise<void> {
    await tick()
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }))
    await tick()
}

const restoreSelection = (): void => {
    document.dispatchEvent(new Event("selectionchange"))
}

function searchFixture(): { editor: HTMLElement, start: Text } {
    const editor = rich(
        "<p>alpha beta gamma</p><p>delta beta epsilon</p>" +
        "<p>zeta delta eta</p>",
    )
    const start = editor.querySelector("p")!.firstChild as Text
    caretAt(start, 0)
    return { editor, start }
}

test("a second prompt search selects the new query, not the old match", async () => {
    const { editor } = searchFixture()

    expect(editor_search(editor, "beta")).toBe(true)
    expect(selected()).toBe("beta")
    expect(editor_search(editor, "delta")).toBe(true)
    expect(selected()).toBe("delta")
    // n continues from the new query's first match.
    expect(editor_search_next(editor)).toBe(true)
    expect(selected()).toBe("delta")
    expect(document.getSelection()?.focusNode?.textContent)
        .toBe("zeta delta eta")
    await stopPin()
})

test("a page restoring its own selection is overridden", async () => {
    const { editor, start } = searchFixture()

    expect(editor_search(editor, "beta")).toBe(true)
    await tick()
    // The page (ProseMirror) re-applies the pre-search caret.
    caretAt(start, 0)
    restoreSelection()
    expect(selected()).toBe("beta")
    await stopPin()
})

test("a model adapter is not DOM-pinned after a prompt search", () => {
    const fake = makeFakeCM6()
    fake.reset("alpha beta gamma")
    const line = document.createElement("div")
    line.textContent = "alpha beta gamma"
    fake.content.append(line)
    const text = line.firstChild as Text
    document.getSelection()!.setBaseAndExtent(text, 0, text, 0)
    const addListener = jest.spyOn(document, "addEventListener")
    try {
        expect(editor_search(fake.content, "beta")).toBe(true)
        expect(addListener).not.toHaveBeenCalledWith(
            "selectionchange",
            expect.any(Function),
            true,
        )
    } finally {
        addListener.mockRestore()
        delete (window as any).view
        delete (window as any).EditorView
    }
})

test("a real key cancels the pin", async () => {
    const { editor, start } = searchFixture()

    expect(editor_search(editor, "beta")).toBe(true)
    await tick()
    caretAt(start, 0)
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "x" }))
    restoreSelection()
    expect(selected()).toBe("")
})

test("another search cancels a pending pin", async () => {
    const { editor, start } = searchFixture()

    expect(editor_search(editor, "beta")).toBe(true)
    expect(editor_search_next(editor)).toBe(true)
    expect(selected()).toBe("beta")
    // The page moves the selection back to the original caret; the old
    // prompt's pin must not resurrect its match.
    caretAt(start, 0)
    restoreSelection()
    expect(selected()).toBe("")
})

describe("revealing a match", () => {
    let scrollBy: jest.Mock
    const originalScrollBy = window.scrollBy

    beforeEach(() => {
        scrollBy = jest.fn()
        ;(window as any).scrollBy = scrollBy
    })

    afterEach(() => {
        ;(window as any).scrollBy = originalScrollBy
    })

    const rect = (top: number): DOMRect => ({
        top,
        bottom: top + 20,
        height: 20,
        left: 0,
        right: 10,
        width: 10,
        x: 0,
        y: top,
        toJSON: () => ({}),
    }) as DOMRect

    /** jsdom has no Range geometry; install the box the reveal helper reads. */
    const mockRangeRect = (box: DOMRect): void => {
        Object.defineProperty(Range.prototype, "getBoundingClientRect", {
            configurable: true,
            writable: true,
            value: () => box,
        })
    }

    test("an off-screen match scrolls into view", async () => {
        const { editor } = searchFixture()
        mockRangeRect(rect(1000))

        expect(editor_search(editor, "beta")).toBe(true)
        // Scroll just enough to leave ten lines of context below the match:
        // its bottom (1020) minus the viewport bottom margin (innerHeight - 200).
        expect(scrollBy).toHaveBeenCalledWith(
            0,
            1020 - (window.innerHeight - 200),
        )
        await stopPin()
    })

    test("an already visible match leaves the viewport alone", async () => {
        const { editor } = searchFixture()
        mockRangeRect(rect(300))

        expect(editor_search(editor, "beta")).toBe(true)
        expect(scrollBy).not.toHaveBeenCalled()
        await stopPin()
    })
})
