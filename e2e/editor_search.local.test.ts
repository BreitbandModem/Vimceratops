import { Key } from "selenium-webdriver"
import { EditorSession } from "./editor_session"
import { EditorPages } from "./editor_fixture"

jest.setTimeout(35000)

// / and ? select the next or previous occurrence of a query anywhere in
// the editor, wrapping around; n and N repeat in the same or the
// opposite direction, and * and # search the word under the caret. The
// tests bind the search commands directly with fixed queries; the last
// test drives the real / prompt through the command line.

const tall = Array.from({ length: 400 }, (_, i) =>
    `<p>${i === 10 || i === 300 ? "needle" : "row" + i} filler text for row ${i}</p>`,
).join("")

const pages = new EditorPages({
    "/": '<!doctype html><div contenteditable="true" id="rich"><p>alpha beta gamma</p><p>delta beta epsilon</p><p>zeta beta eta</p><p>omega delta theta</p></div><textarea id="plain"></textarea>',
    "/start": '<!doctype html><div contenteditable="true" id="rich"><p>beta gamma</p><p>delta beta epsilon</p></div><textarea id="plain"></textarea>',
    "/tall": `<!doctype html><div contenteditable="true" id="rich">${tall}</div>`,
    "/modal": '<!doctype html><div id="modal" style="height:220px;overflow-y:auto;border:1px solid #ccc">' +
        `<div contenteditable="true" id="rich">${tall}</div></div>`,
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

async function openEditor(id: string, path = "/") {
    await session.config({
        "/": "vim.search beta",
        "?": "vim.search_backward beta",
        n: "vim.search_next",
        N: "vim.search_previous",
        "*": "vim.search_word_forward",
        "#": "vim.search_word_backward",
    })
    await session.open(pages.url(path), id)
}

const selection = () => session.execute<[string, string, number]>(`
    const selection = document.getSelection()
    return [
        selection.toString(),
        selection.focusNode ? selection.focusNode.textContent : null,
        selection.focusOffset,
    ]
`)

const waitForSelection = async (expected: [string, string, number]) => {
    await session.waitFor(`selection ${JSON.stringify(expected)}`, async () =>
        JSON.stringify(await selection()) === JSON.stringify(expected))
    expect(await selection()).toEqual(expected)
}

const place = (paragraph: number, offset: number) => session.execute(`
    const text = document.querySelectorAll("#rich p")[${paragraph}].firstChild
    document.getSelection().setBaseAndExtent(text, ${offset}, text, ${offset})
    return true
`)

const plainSelection = () => session.execute<[number, number]>(
    'return [document.getElementById("plain").selectionStart, document.getElementById("plain").selectionEnd]')

const waitForPlainSelection = async (expected: [number, number]) => {
    await session.waitFor(`textarea selection ${expected}`, async () =>
        JSON.stringify(await plainSelection()) === JSON.stringify(expected))
    expect(await plainSelection()).toEqual(expected)
}

const promptDisplay = () =>
    session.execute<string>(
        'return document.getElementById("vimceratops-commandline")?.style.display ?? "missing"',
    )

/** Drive the real / prompt: type through the document, not input.sendKeys,
 * so a page stealing focus from the prompt cannot pass unnoticed. */
async function promptSearch(query: string): Promise<void> {
    await session.press("/")
    await session.waitFor("the commandline to own focus", async () =>
        await session.execute<boolean>(
            'return document.activeElement === document.querySelector("#vimceratops-commandline input")',
        ))
    await session.press(query)
    await session.press(Key.ENTER)
    await session.waitFor("the commandline to close", async () =>
        (await promptDisplay()) === "none")
}

/** Whether the browser's current selection sits inside the viewport. */
const matchInViewport = () =>
    session.execute<boolean>(`
        const selection = document.getSelection()
        if (!selection || !selection.rangeCount) return false
        const rect = selection.getRangeAt(0).getBoundingClientRect()
        return rect.top >= 0 && rect.bottom <= window.innerHeight
    `)

test("forward search selects the next match, n walks and wraps, N returns", async () => {
    await openEditor("rich")
    await place(0, 0)
    await session.press("/")
    await waitForSelection(["beta", "alpha beta gamma", 10])
    await session.press("n")
    await waitForSelection(["beta", "delta beta epsilon", 10])
    await session.press("n")
    await waitForSelection(["beta", "zeta beta eta", 9])
    await session.press("n")
    await waitForSelection(["beta", "alpha beta gamma", 10])
    await session.press("N")
    await waitForSelection(["beta", "zeta beta eta", 9])
})

test("backward search wraps to the last match", async () => {
    await openEditor("rich")
    await place(1, 0)
    await session.press("?")
    await waitForSelection(["beta", "alpha beta gamma", 10])
    await session.press("N")
    await waitForSelection(["beta", "delta beta epsilon", 10])
})

test("a miss declines without moving the caret", async () => {
    await session.config({ "/": "vim.search zzz" })
    await session.open(pages.url("/"), "rich")
    await place(0, 3)
    await session.press("/")
    // The command is a decline: busier pages may take a turn to finish it.
    await session.waitForMode("input")
    expect(await selection()).toEqual(["", "alpha beta gamma", 3])
})

test("* searches for the word under the caret, wrapping", async () => {
    await openEditor("rich")
    await place(0, 2)
    await session.press("*")
    await waitForSelection(["alpha", "alpha beta gamma", 5])
})

test("searches select matches in textareas", async () => {
    await openEditor("plain")
    await session.execute(`
        const plain = document.getElementById("plain")
        plain.value = "one beta two beta three"
        plain.setSelectionRange(0, 0)
        return true
    `)
    await session.press("/")
    await waitForPlainSelection([4, 8])
    await session.press("n")
    await waitForPlainSelection([13, 17])
})

test("backward search from the first match wraps to the last one", async () => {
    await openEditor("rich", "/start")
    await place(0, 0)
    await session.press("?")
    await waitForSelection(["beta", "delta beta epsilon", 10])
})

test("backward search in a textarea wraps from the first match", async () => {
    await openEditor("plain")
    await session.execute(`
        const plain = document.getElementById("plain")
        plain.value = "beta one beta two"
        plain.setSelectionRange(0, 0)
        return true
    `)
    await session.press("?")
    await waitForPlainSelection([9, 13])
})

test("the / prompt searches through the guest command line", async () => {
    await session.config({ "/": "prompt_search forward" })
    await session.open(pages.url("/"), "rich")
    await place(0, 0)
    await session.press("/")
    // Type through the document, not input.sendKeys: the latter focuses the
    // input for us and would hide a page stealing focus from the prompt.
    await session.waitFor(
        "the commandline to own focus",
        async () =>
            await session.execute<boolean>(
                'return document.activeElement === document.querySelector("#vimceratops-commandline input")',
            ),
    )
    await session.press("beta")
    const value = await session.execute<string>(
        'return document.querySelector("#vimceratops-commandline input").value',
    )
    expect(value).toBe("beta")
    await session.press(Key.ENTER)
    await waitForSelection(["beta", "alpha beta gamma", 10])
})

test("a second / prompt searches for the new query, and n continues from it", async () => {
    await session.config({ "/": "prompt_search forward", n: "vim.search_next" })
    await session.open(pages.url("/"), "rich")
    await place(0, 0)
    await promptSearch("beta")
    await waitForSelection(["beta", "alpha beta gamma", 10])
    // The previous match is restored while the second prompt is open, but the
    // search must start from it and land on the new query.
    await promptSearch("delta")
    await waitForSelection(["delta", "delta beta epsilon", 5])
    await session.press("n")
    await waitForSelection(["delta", "omega delta theta", 11])
})

test("a search far down the document scrolls the match into view", async () => {
    await session.config({ "/": "prompt_search forward", n: "vim.search_next" })
    await session.open(pages.url("/tall"), "rich")
    await place(0, 0)
    await promptSearch("needle")
    await waitForSelection(["needle", "needle filler text for row 10", 6])
    expect(await matchInViewport()).toBe(true)
    const firstScroll = await session.execute<number>("return window.scrollY")

    await session.press("n")
    await waitForSelection(["needle", "needle filler text for row 300", 6])
    expect(await matchInViewport()).toBe(true)
    const secondScroll = await session.execute<number>("return window.scrollY")
    expect(secondScroll).toBeGreaterThan(firstScroll)
})

test("a search inside a modal scrolls its own container", async () => {
    await session.config({ "/": "prompt_search forward" })
    await session.open(pages.url("/modal"), "rich")
    await place(0, 0)
    await promptSearch("needle")
    await waitForSelection(["needle", "needle filler text for row 10", 6])
    const before = await session.execute<number>(
        'return document.getElementById("modal").scrollTop',
    )

    // The page itself does not scroll; the modal's scroll area does, and the
    // match lands inside the part of it that is visible.
    await session.press("n")
    await waitForSelection(["needle", "needle filler text for row 300", 6])
    expect(await session.execute<number>(
        'return document.getElementById("modal").scrollTop',
    )).toBeGreaterThan(before)
    expect(await session.execute<number>("return window.scrollY")).toBe(0)
    expect(await session.execute<boolean>(`
        const modal = document.getElementById("modal").getBoundingClientRect()
        const match = document.getSelection().getRangeAt(0).getBoundingClientRect()
        const top = Math.max(modal.top, 0)
        const bottom = Math.min(modal.bottom, window.innerHeight)
        return match.top >= top && match.bottom <= bottom
    `)).toBe(true)
})

test("n repeats the prompted direction after N went the other way", async () => {
    await openEditor("rich")
    await place(0, 0)
    await session.press("/")
    await waitForSelection(["beta", "alpha beta gamma", 10])
    await session.press("n")
    await waitForSelection(["beta", "delta beta epsilon", 10])
    await session.press("n")
    await waitForSelection(["beta", "zeta beta eta", 9])
    await session.press("N")
    await waitForSelection(["beta", "delta beta epsilon", 10])
    // n goes forward again instead of inheriting N's direction.
    await session.press("n")
    await waitForSelection(["beta", "zeta beta eta", 9])
})
