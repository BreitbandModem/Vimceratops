import { Key } from "selenium-webdriver"
import { EditorSession } from "./editor_session"
import { EditorPages } from "./editor_fixture"

jest.setTimeout(35000)

// f/t/F/T find a character on the caret's logical line; ; and , repeat or
// reverse the last find. r replaces the character under the caret. All
// five capture one key in the editorchar mode, which Escape or any
// non-character key cancels.

const pages = new EditorPages({
    "/": `<!doctype html>
        <div contenteditable="true" id="rich">
            <p id="line">alpha Beta gamma</p>
            <p><strong id="strong">bold</strong> tail</p>
            <p id="broken">one two<br>three four</p>
            <p id="hard">ab<br>cd</p>
        </div>
        <textarea id="plain"></textarea>`,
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
    await session.config(
        {
            f: "vim.find",
            t: "vim.till",
            F: "vim.find_backward",
            T: "vim.till_backward",
            ";": "vim.find_repeat",
            ",": "vim.find_repeat_reverse",
            r: "vim.replace",
            h: "vim.backward_char",
        },
        { inputmodeblockunmapped: "true" },
    )
    await session.open(pages.url("/"), id)
}

const focus = () => session.execute<[string, number]>(`
    const selection = document.getSelection()
    return [selection.focusNode.textContent, selection.focusOffset]
`)

const waitForFocus = async (expected: [string, number]) => {
    await session.waitFor(`caret ${JSON.stringify(expected)}`, async () =>
        JSON.stringify(await focus()) === JSON.stringify(expected))
    expect(await focus()).toEqual(expected)
}

const plainSelection = () => session.execute<[number, number]>(
    'return [document.getElementById("plain").selectionStart, document.getElementById("plain").selectionEnd]')

const waitForPlainSelection = async (expected: [number, number]) => {
    await session.waitFor(`textarea selection ${expected}`, async () =>
        JSON.stringify(await plainSelection()) === JSON.stringify(expected))
    expect(await plainSelection()).toEqual(expected)
}

const startCapture = async (key: string) => {
    await session.press(key)
    await session.waitForMode("editorchar")
}

test("f jumps within the line, ; repeats and , reverses", async () => {
    await openEditor("rich")
    await session.execute(`
        const text = document.getElementById("line").firstChild
        document.getSelection().setBaseAndExtent(text, 2, text, 2)
        return true
    `)
    await startCapture("f")
    await session.press("a")
    await session.waitForMode("input")
    await waitForFocus(["alpha Beta gamma", 4])
    await session.press(";")
    await waitForFocus(["alpha Beta gamma", 9])
    await session.press(",")
    await waitForFocus(["alpha Beta gamma", 4])
})

test("t stops before the character, F and T search backward", async () => {
    await openEditor("rich")
    await session.execute(`
        const text = document.getElementById("line").firstChild
        document.getSelection().setBaseAndExtent(text, 2, text, 2)
        return true
    `)
    await startCapture("t")
    await session.press("a")
    await session.waitForMode("input")
    await waitForFocus(["alpha Beta gamma", 3])
    await session.execute(`
        const text = document.getElementById("line").firstChild
        document.getSelection().setBaseAndExtent(text, 9, text, 9)
        return true
    `)
    await startCapture("F")
    await session.press("a")
    await session.waitForMode("input")
    await waitForFocus(["alpha Beta gamma", 4])
    await session.execute(`
        const text = document.getElementById("line").firstChild
        document.getSelection().setBaseAndExtent(text, 9, text, 9)
        return true
    `)
    await startCapture("T")
    await session.press("a")
    await session.waitForMode("input")
    await waitForFocus(["alpha Beta gamma", 5])
})

test("finds stay on the logical line and a miss leaves the caret and mode alone", async () => {
    await openEditor("rich")
    await session.execute(`
        const second = [...document.getElementById("broken").childNodes]
            .find(node => node.nodeType === 3 && node.textContent.includes("three"))
        document.getSelection().setBaseAndExtent(second, 1, second, 1)
        return true
    `)
    await startCapture("f")
    await session.press("e")
    await session.waitForMode("input")
    await waitForFocus(["three four", 3])
    // No t after the caret on this line: a miss keeps the position.
    await startCapture("f")
    await session.press("t")
    await session.waitForMode("input")
    await waitForFocus(["three four", 3])
    // The miss ended the capture: h moves again.
    await session.press("h")
    await waitForFocus(["three four", 2])
})

test("an uppercase target captures through Shift", async () => {
    await openEditor("rich")
    await session.execute(`
        const text = document.getElementById("line").firstChild
        document.getSelection().setBaseAndExtent(text, 2, text, 2)
        return true
    `)
    await startCapture("f")
    await session.press("B")
    await session.waitForMode("input")
    await waitForFocus(["alpha Beta gamma", 6])
})

test("r replaces the character under the caret and keeps formatting", async () => {
    await openEditor("rich")
    await session.execute(`
        const text = document.getElementById("strong").firstChild
        document.getSelection().setBaseAndExtent(text, 1, text, 1)
        return true
    `)
    await startCapture("r")
    await session.press("Q")
    await session.waitForMode("input")
    await session.waitFor("the replaced character", async () =>
        (await session.html("rich")).includes('<strong id="strong">bQld</strong> tail'))
    expect(await session.html("rich")).toContain('<strong id="strong">bQld</strong> tail')
})

test("r declines on a hard break and returns to input mode", async () => {
    await openEditor("rich")
    const before = await session.execute<string>(`
        const text = document.getElementById("hard").firstChild
        document.getSelection().setBaseAndExtent(text, 2, text, 2)
        return document.getElementById("rich").innerHTML
    `)
    await startCapture("r")
    await session.press("X")
    await session.waitForMode("input")
    expect(await session.html("rich")).toBe(before)
    await session.press("h")
    await waitForFocus(["ab", 1])
})

test("Escape and non-character keys cancel the capture", async () => {
    await openEditor("rich")
    const before = await session.execute<string>(`
        const text = document.getElementById("line").firstChild
        document.getSelection().setBaseAndExtent(text, 2, text, 2)
        return document.getElementById("rich").innerHTML
    `)
    await startCapture("f")
    await session.press(Key.ESCAPE)
    await session.waitForMode("input")
    await startCapture("f")
    await session.press(Key.ENTER)
    await session.waitForMode("input")
    expect(await session.html("rich")).toBe(before)
    await session.press("h")
    await waitForFocus(["alpha Beta gamma", 1])
})

test("f walks forward with ; and , keeps walking backward past the start", async () => {
    await openEditor("plain")
    await session.execute(`
        const plain = document.getElementById("plain")
        plain.value = "a.b.c.d.e.f"
        plain.setSelectionRange(4, 4)
        return true
    `)
    await startCapture("f")
    await session.press(".")
    await session.waitForMode("input")
    await waitForPlainSelection([5, 5])
    await session.press(";")
    await session.press(";")
    await waitForPlainSelection([9, 9])
    // Every , continues backward, past the original starting point 4.
    await session.press(",", ",", ",", ",")
    await waitForPlainSelection([1, 1])
})

test("F walks backward with ; and , keeps walking forward past the start", async () => {
    await openEditor("plain")
    await session.execute(`
        const plain = document.getElementById("plain")
        plain.value = "a.b.c.d.e.f"
        plain.setSelectionRange(6, 6)
        return true
    `)
    await startCapture("F")
    await session.press(".")
    await session.waitForMode("input")
    await waitForPlainSelection([5, 5])
    // Every , continues forward; the first already passes the original
    // starting point 6.
    await session.press(",", ",")
    await waitForPlainSelection([9, 9])
})

test("find and replace work in textareas", async () => {
    await openEditor("plain")
    await session.execute(`
        const plain = document.getElementById("plain")
        plain.value = "alpha beta"
        plain.setSelectionRange(2, 2)
        return true
    `)
    await startCapture("f")
    await session.press("a")
    await session.waitForMode("input")
    await waitForPlainSelection([4, 4])
    await session.press(";")
    await waitForPlainSelection([9, 9])
    await startCapture("r")
    await session.press("X")
    await session.waitForMode("input")
    await session.waitFor("the replaced character", async () =>
        (await session.text("plain")) === "alpha betX")
    expect(await session.text("plain")).toBe("alpha betX")
})

test("the indicator and field ring show editorchar while a find waits", async () => {
    await openEditor("rich")
    await session.execute(`
        const text = document.getElementById("line").firstChild
        document.getSelection().setBaseAndExtent(text, 2, text, 2)
        return true
    `)
    await startCapture("f")
    // One-key capture is its own mode, not insert: the guest badge and the
    // field-mode dataset both follow it. (The guest badge replaces
    // Tridactyl's status indicator in this standalone port.)
    expect(await session.execute<[string, string, string]>(`
        const badge = document.getElementById("vimceratops-mode")
        return [
            document.documentElement.dataset.vimceratopsFieldMode || "",
            badge?.dataset.mode || "",
            badge?.textContent || "",
        ]
    `)).toEqual(["char", "char", "VIM CHAR"])
    await session.press("a")
    await session.waitForMode("input")
    expect(await session.execute<string>(
        'return document.documentElement.dataset.vimceratopsFieldMode || ""',
    )).toBe("normal")
})
