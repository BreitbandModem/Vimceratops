import { createServer } from "http"
import { AddressInfo } from "net"
import { Key } from "selenium-webdriver"
import { EditorSession } from "./editor_session"

jest.setTimeout(35000)

const server = createServer((_request, response) => {
    response.setHeader("Content-Type", "text/html; charset=utf-8")
    response.end('<!doctype html><div contenteditable="true" id="rich"><strong>bold </strong>word next<em> italic</em></div><textarea id="plain"></textarea>')
})

let session: EditorSession
let url: string

beforeAll(async () => {
    await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve))
    url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`
    session = await EditorSession.start()
})
afterAll(async () => {
    await session.stop()
    await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()))
})
afterEach(() => session.reset())

async function openEditor(id: string) {
    await session.config(
        {
            d: "vim.operator_start d",
            c: "vim.operator_start c",
            i: "mode insert",
        },
        { inputmodeblockunmapped: "true" },
    )
    await session.open(url, id)
}

async function startOperator(key: "d" | "c") {
    await session.press(key)
    await session.waitForMode("editoroperator")
}

async function waitForValue(id: string, expected: string) {
    await session.waitFor(`#${id} to become ${JSON.stringify(expected)}`, async () =>
        (await session.text(id)) === expected)
    expect(await session.text(id)).toBe(expected)
}

test("dw and db use Vim word starts in a textarea", async () => {
    await openEditor("plain")
    await session.execute(`
        const editor = document.getElementById("plain")
        editor.value = "one   two three"
        editor.setSelectionRange(0, 0)
    `)
    await startOperator("d")
    await session.press("w")
    await session.waitForMode("input")
    await waitForValue("plain", "two three")
    await session.execute('document.getElementById("plain").setSelectionRange(3, 3)')
    await startOperator("d")
    await session.press("b")
    await session.waitForMode("input")
    await waitForValue("plain", " three")
})

test("dw in rich text preserves neighboring formatting and Undo", async () => {
    await openEditor("rich")
    const before = await session.execute<string>(`
        const editor = document.getElementById("rich")
        const text = editor.childNodes[1]
        document.getSelection().setBaseAndExtent(text, 0, text, 0)
        return editor.innerHTML
    `)
    await startOperator("d")
    await session.press("w")
    await session.waitForMode("input")
    await session.waitFor("the word to be deleted", async () =>
        (await session.text("rich")) === "bold next italic")
    expect(await session.text("rich")).toBe("bold next italic")
    expect(await session.execute<string>('return document.querySelector("#rich strong").textContent')).toBe("bold ")
    expect(await session.execute<string>('return document.querySelector("#rich em").textContent')).toBe(" italic")
    expect(await session.execute<boolean>('return document.execCommand("undo")')).toBe(true)
    expect(await session.html("rich")).toBe(before)
})

test('di( and da( select the nested text object as an operator', async () => {
    await openEditor("plain")
    const value = 'say (outer (inner) tail) end'
    const place = () => session.execute(`
        const editor = document.getElementById("plain")
        editor.value = ${JSON.stringify(value)}
        editor.setSelectionRange(${value.indexOf("inner") + 2}, ${value.indexOf("inner") + 2})
    `)
    await place()
    await startOperator("d")
    await session.press("i", "(")
    await session.waitForMode("input")
    await waitForValue("plain", 'say (outer () tail) end')
    await place()
    await startOperator("d")
    await session.press("a", "(")
    await session.waitForMode("input")
    await waitForValue("plain", 'say (outer  tail) end')
})

test('ci" enters insert mode and replaces only the quoted contents', async () => {
    await openEditor("plain")
    const value = 'say “word” end'
    await session.execute(`
        const editor = document.getElementById("plain")
        editor.value = ${JSON.stringify(value)}
        editor.setSelectionRange(${value.indexOf("word") + 2}, ${value.indexOf("word") + 2})
    `)
    await startOperator("c")
    await session.press("i", '"')
    await session.waitForMode("insert")
    await session.press("new")
    await waitForValue("plain", 'say “new” end')
})

test("an unsupported key cancels the pending operator without editing the field", async () => {
    await openEditor("plain")
    await session.execute(`
        const editor = document.getElementById("plain")
        editor.value = "keep"
        editor.setSelectionRange(2, 2)
    `)
    await startOperator("d")
    await session.press("q")
    await session.waitForMode("input")
    expect(await session.text("plain")).toBe("keep")
    // The abort returned to input mode by itself: editing continues
    // without Escape. This is the positive control that the binding is live.
    await session.press("i")
    await session.waitForMode("insert")
    await session.press("x")
    await waitForValue("plain", "kexep")
})

test("Escape cancels a pending operator without editing the field", async () => {
    await openEditor("plain")
    await session.execute(`
        const editor = document.getElementById("plain")
        editor.value = "keep"
        editor.setSelectionRange(2, 2)
    `)
    await startOperator("d")
    await session.press(Key.ESCAPE)
    await session.waitForMode("input")
    expect(await session.text("plain")).toBe("keep")
    await session.press("i")
    await session.waitForMode("insert")
    await session.press("x")
    await waitForValue("plain", "kexep")
})
