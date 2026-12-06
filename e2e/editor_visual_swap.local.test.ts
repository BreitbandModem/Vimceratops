import { EditorSession } from "./editor_session"
import { EditorPages } from "./editor_fixture"

jest.setTimeout(35000)

const pages = new EditorPages({
    "/": '<!doctype html><div contenteditable="true" id="rich"><h2>One</h2><p><strong>Two</strong></p><p>Three</p></div><textarea id="plain"></textarea>',
})

let session: EditorSession

beforeAll(async () => {
    await pages.listen()
    session = await EditorSession.start()
})
afterAll(async () => {
    await session.stop()
    await pages.close()
})
afterEach(() => session.reset())

async function openEditor(id: string) {
    await session.config({
        v: "mode editorvisual",
        V: "composite vim.visual_line_start ; mode editorvisualline",
    })
    await session.open(pages.url("/"), id)
}

const selected = () => session.execute<string>(
    'return document.getSelection().toString()')

const waitForSelected = async (expected: string) => {
    await session.waitFor(`selection ${JSON.stringify(expected)}`, async () =>
        (await selected()) === expected)
    expect(await selected()).toBe(expected)
}

const ranges = () => session.execute<[number, number, string]>(`
    const editor = document.getElementById("plain")
    return [editor.selectionStart, editor.selectionEnd, editor.selectionDirection]
`)

const waitForRanges = async (expected: [number, number, string]) => {
    await session.waitFor(`textarea selection ${JSON.stringify(expected)}`, async () =>
        JSON.stringify(await ranges()) === JSON.stringify(expected))
    expect(await ranges()).toEqual(expected)
}

const bounds = () => session.execute<[number, number, number, number]>(`
    const selection = document.getSelection(), range = selection.getRangeAt(0)
    return [range.startOffset, range.endOffset, selection.anchorOffset, selection.focusOffset]
`)

const waitForBounds = async (expected: [number, number, number, number]) => {
    await session.waitFor(`DOM bounds ${JSON.stringify(expected)}`, async () =>
        JSON.stringify(await bounds()) === JSON.stringify(expected))
    expect(await bounds()).toEqual(expected)
}

const startVisual = async () => {
    await session.press("v")
    await session.waitForMode("editorvisual")
}

const startVisualLine = async () => {
    await session.press("V")
    await session.waitForMode("editorvisualline")
}

test("o swaps rich-text visual ends without changing selected text", async () => {
    await openEditor("rich")
    await session.execute(`
        const text = document.querySelector("#rich strong").firstChild
        document.getSelection().setBaseAndExtent(text, 0, text, 0)
    `)
    await startVisual()
    await session.press("l", "l")
    await waitForSelected("Tw")
    await session.press("o")
    await session.waitFor("the swapped rich-text anchor", async () => {
        const [anchorOffset, focusOffset, text] =
            await session.execute<[number, number, string]>(`
                const selection = document.getSelection()
                return [selection.anchorOffset, selection.focusOffset, selection.toString()]
            `)
        return anchorOffset === 2 && focusOffset === 0 && text === "Tw"
    })
    await session.press("l")
    await waitForSelected("w")
})

test("o reverses textarea visual direction and the next h extends it", async () => {
    await openEditor("plain")
    await session.execute(`
        const editor = document.getElementById("plain")
        editor.value = "abcdef"
        editor.setSelectionRange(2, 2)
    `)
    await startVisual()
    await session.press("l", "l")
    await session.press("o")
    await waitForRanges([2, 4, "backward"])
    await session.press("h")
    await waitForRanges([1, 4, "backward"])
})

test("o reverses linewise anchor in a textarea and j/k continue from the other end", async () => {
    await openEditor("plain")
    await session.execute(`
        const editor = document.getElementById("plain")
        editor.value = "one\\ntwo\\nthree"
        editor.setSelectionRange(5, 5)
    `)
    await startVisualLine()
    await session.press("j")
    await waitForRanges([4, 13, "forward"])
    await session.press("o")
    await waitForRanges([4, 13, "backward"])
    await session.press("k")
    await waitForRanges([0, 13, "backward"])
})

test("o swaps linewise DOM anchor/focus while preserving the selected blocks", async () => {
    await openEditor("rich")
    await session.execute(`
        const text = document.querySelector("#rich strong").firstChild
        document.getSelection().setBaseAndExtent(text, 1, text, 1)
    `)
    await startVisualLine()
    await session.press("j")
    await waitForBounds([1, 3, 1, 3])
    await session.press("o")
    await waitForBounds([1, 3, 3, 1])
    await session.press("k")
    await waitForBounds([0, 3, 3, 0])
})
