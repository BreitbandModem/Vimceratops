import { createServer } from "http"
import { AddressInfo } from "net"
import { EditorSession } from "./editor_session"

jest.setTimeout(35000)

// C deletes from the caret to the end of the logical line and enters
// insert mode. The mode switch comes from the composite's second step,
// which runs only after the deletion's promise resolved, so typing the
// replacement cannot race the edit. With inputmodeblockunmapped the
// typed text also proves insert mode took over.

const server = createServer((_request, response) => {
    response.setHeader("Content-Type", "text/html")
    response.end('<!doctype html><div contenteditable="true" id="rich"><p>alpha beta</p><p><strong>omega</strong></p></div><textarea id="plain"></textarea>')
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
        { C: "composite vim.delete_to_line_end ; mode insert" },
        { inputmodeblockunmapped: "true" },
    )
    await session.open(url, id)
}

const waitForHTML = async (expected: string) => {
    await session.waitFor(`rich HTML ${expected}`, async () =>
        (await session.html("rich")) === expected)
    expect(await session.html("rich")).toBe(expected)
}

const waitForTextarea = async (expected: string) => {
    await session.waitFor(`textarea ${JSON.stringify(expected)}`, async () =>
        (await session.text("plain")) === expected)
    expect(await session.text("plain")).toBe(expected)
}

test("C deletes to the line end and typing replaces it, keeping formatting", async () => {
    await openEditor("rich")
    const before = await session.execute<string>(`
        const editor = document.getElementById("rich")
        const text = editor.querySelector("p").firstChild
        document.getSelection().setBaseAndExtent(text, 2, text, 2)
        return editor.innerHTML
    `)
    await session.press("C")
    await session.waitForMode("insert")
    await waitForHTML("<p>al</p><p><strong>omega</strong></p>")
    await session.press("N", "E", "W")
    await waitForHTML("<p>alNEW</p><p><strong>omega</strong></p>")
    // Deletion and replacement are separate native undo units.
    expect(await session.execute<boolean>('return document.execCommand("undo")')).toBe(true)
    expect(await session.execute<boolean>('return document.execCommand("undo")')).toBe(true)
    expect(await session.html("rich")).toBe(before)
})

test("C deletes a textarea line's tail and typing replaces it", async () => {
    await openEditor("plain")
    await session.execute(`
        const editor = document.getElementById("plain")
        editor.value = "alpha beta\\ngamma"
        editor.setSelectionRange(2, 2)
        return true
    `)
    await session.press("C")
    await session.waitForMode("insert")
    await waitForTextarea("al\ngamma")
    await session.press("N", "E", "W")
    await waitForTextarea("alNEW\ngamma")
    // Deletion and replacement are separate native undo units.
    expect(await session.execute<boolean>('return document.execCommand("undo")')).toBe(true)
    expect(await session.execute<boolean>('return document.execCommand("undo")')).toBe(true)
    expect(await session.text("plain")).toBe("alpha beta\ngamma")
})
