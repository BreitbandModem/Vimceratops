import { By, Key } from "selenium-webdriver"
import { EditorSession } from "./editor_session"
import { EditorPages } from "./editor_fixture"

jest.setTimeout(35000)

// / and ? select the next or previous occurrence of a query anywhere in
// the editor, wrapping around; n and N repeat in the same or the
// opposite direction, and * and # search the word under the caret. The
// tests bind the search commands directly with fixed queries; the last
// test drives the real / prompt through the command line.

const pages = new EditorPages({
    "/": '<!doctype html><div contenteditable="true" id="rich"><p>alpha beta gamma</p><p>delta beta epsilon</p><p>zeta beta eta</p></div><textarea id="plain"></textarea>',
    "/start": '<!doctype html><div contenteditable="true" id="rich"><p>beta gamma</p><p>delta beta epsilon</p></div><textarea id="plain"></textarea>',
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
    const input = await session.driver.findElement(
        By.css("#vimceratops-commandline input"),
    )
    await input.sendKeys("beta")
    const value = await session.execute<string>(
        'return document.querySelector("#vimceratops-commandline input").value',
    )
    expect(value).toBe("beta")
    await input.sendKeys(Key.ENTER)
    await waitForSelection(["beta", "alpha beta gamma", 10])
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
