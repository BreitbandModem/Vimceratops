import { Key } from "selenium-webdriver"
import { EditorSession } from "./editor_session"
import { EditorPages } from "./editor_fixture"

jest.setTimeout(35000)

// Visual p replaces the selection with the unnamed register: a
// charwise register replaces the selected characters, a linewise one
// replaces the touched line units, and over selected whole lines a
// charwise register makes the first unit its text and removes the rest.

const pages = new EditorPages({
    "/": '<!doctype html><div contenteditable="true" id="rich"><p>alpha beta</p><p>gamma delta</p><p>epsilon</p></div><textarea id="plain"></textarea>',
    "/only": '<!doctype html><div contenteditable="true" id="rich"><p>alpha beta</p></div><textarea id="plain"></textarea>',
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

async function openEditor(path = "/") {
    await session.config(
        {
            y: "vim.operator_start y",
            Y: "vim.yank_to_line_end",
            v: "mode editorvisual",
            V: "vim.visual_line_start",
        },
        { inputmodeblockunmapped: "true" },
    )
    await session.open(pages.url(path))
}

async function primeRegister(linewise: boolean) {
    await session.focus("plain")
    await session.execute(`
        const plain = document.getElementById("plain")
        plain.value = "NEW"
        plain.setSelectionRange(0, 0)
        return true
    `)
    if (linewise) {
        await session.press("y")
        await session.waitForMode("editoroperator")
        await session.press("y")
    } else {
        await session.press("Y")
    }
    await session.waitForMode("input")
}

async function openRich(paragraph: number, offset: number) {
    await session.focus("rich")
    await session.execute(`
        const text = document.querySelectorAll("#rich p")[${paragraph}].firstChild
        document.getSelection().setBaseAndExtent(text, ${offset}, text, ${offset})
        return true
    `)
}

const richLines = () => session.texts("rich", ":scope > p")

const waitForRichLines = async (expected: string[]) => {
    await session.waitFor(`rich lines ${JSON.stringify(expected)}`, async () =>
        JSON.stringify(await richLines()) === JSON.stringify(expected))
    expect(await richLines()).toEqual(expected)
}

const startVisual = async (linewise = false) => {
    await session.press(linewise ? "V" : "v")
    await session.waitForMode(linewise ? "editorvisualline" : "editorvisual")
}

test("a charwise register replaces the selected characters", async () => {
    await openEditor()
    await primeRegister(false)
    await openRich(0, 0)
    await startVisual()
    await session.press("l", "l", "l")
    await session.press("p")
    await session.waitForMode("input")
    await waitForRichLines(["NEWha beta", "gamma delta", "epsilon"])
    expect(await session.execute<boolean>('return document.execCommand("undo")')).toBe(true)
    expect(await richLines()).toEqual(["alpha beta", "gamma delta", "epsilon"])
})

test("a linewise register replaces the line a charwise selection touches", async () => {
    await openEditor()
    await primeRegister(true)
    await openRich(1, 2)
    await startVisual()
    await session.press("l", "l")
    await session.press("p")
    await session.waitForMode("input")
    await waitForRichLines(["alpha beta", "NEW", "epsilon"])
})

test("a linewise register replaces the selected whole lines", async () => {
    await openEditor()
    await primeRegister(true)
    await openRich(1, 2)
    await startVisual(true)
    await session.press("p")
    await session.waitForMode("input")
    await waitForRichLines(["alpha beta", "NEW", "epsilon"])
})

test("a linewise register replaces several selected lines with its lines", async () => {
    await openEditor()
    await primeRegister(true)
    await openRich(1, 2)
    await startVisual(true)
    await session.press("j")
    await session.press("p")
    await session.waitForMode("input")
    await waitForRichLines(["alpha beta", "NEW"])
})

test("a charwise register over selected lines makes the first their text", async () => {
    await openEditor()
    await primeRegister(false)
    await openRich(1, 2)
    await startVisual(true)
    await session.press("p")
    await session.waitForMode("input")
    await waitForRichLines(["alpha beta", "NEW", "epsilon"])
})

test("a charwise register over several selected lines removes the rest", async () => {
    await openEditor()
    await primeRegister(false)
    await openRich(1, 2)
    await startVisual(true)
    await session.press("j")
    await session.press("p")
    await session.waitForMode("input")
    await waitForRichLines(["alpha beta", "NEW"])
})

test("a linewise register replaces the only line instead of dropping it", async () => {
    await openEditor("/only")
    await primeRegister(true)
    await openRich(0, 2)
    await startVisual(true)
    await session.press("p")
    await session.waitForMode("input")
    await waitForRichLines(["NEW"])
})

test("a linewise register replaces every selected line, first to last", async () => {
    await openEditor()
    await primeRegister(true)
    await openRich(0, 2)
    await startVisual(true)
    await session.press("j", "j")
    await session.press("p")
    await session.waitForMode("input")
    await waitForRichLines(["NEW"])
})

test("a linewise register replaces selected textarea lines", async () => {
    await openEditor()
    await primeRegister(true)
    await session.focus("plain")
    await session.execute(`
        const plain = document.getElementById("plain")
        plain.value = "one\\ntwo\\nthree"
        plain.setSelectionRange(5, 5)
        return true
    `)
    await startVisual(true)
    await session.press("p")
    await session.waitForMode("input")
    await session.waitFor("the linewise textarea paste", async () =>
        (await session.text("plain")) === "one\nNEW\nthree")
    expect(await session.text("plain")).toBe("one\nNEW\nthree")
})

test("an empty register declines and keeps the text", async () => {
    await openEditor()
    await openRich(0, 0)
    const before = await session.html("rich")
    await startVisual()
    await session.press("l", "l")
    await session.press("p")
    await session.waitForMode("input")
    expect(await session.html("rich")).toBe(before)
    expect(await richLines()).toEqual(["alpha beta", "gamma delta", "epsilon"])
})
