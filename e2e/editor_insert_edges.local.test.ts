import { createServer } from "http"
import { AddressInfo } from "net"
import { Key } from "selenium-webdriver"
import { EditorSession } from "./editor_session"

jest.setTimeout(35000)

const zwsp = "​"

const server = createServer((_request, response) => {
    response.setHeader("Content-Type", "text/html; charset=utf-8")
    response.end(`<!doctype html>
        <textarea id="plain"></textarea>
        <div contenteditable="true" id="rich"></div>`)
})

let session: EditorSession
let url: string

beforeAll(async () => {
    await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve))
    url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`
    session = await EditorSession.start()
    // The suite also tests Escape returning to input between the two inserts.
    await session.execute(
        'return tri.config.set("imaps", "<Escape>", "mode input")',
    )
})
afterAll(async () => {
    await session.stop()
    await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()))
})
afterEach(() => session.reset())

async function open(id: string) {
    await session.config(
        {
            I: "composite vim.motion line_first_nonblank ; mode insert",
            A: "composite vim.motion line_end ; mode insert",
        },
        { inputmodeblockunmapped: "true" },
    )
    await session.execute(
        'return tri.config.set("imaps", "<Escape>", "mode input")',
    )
    await session.open(url, id)
}

test("I inserts at the first non-blank and A appends at line end in textareas", async () => {
    await open("plain")
    await session.execute(`
        const editor = document.getElementById("plain")
        editor.value = "  hello world"
        editor.setSelectionRange(8, 8)
    `)
    await session.press("I")
    await session.waitForMode("insert")
    await session.press("XY")
    await session.waitFor("the inserted text", async () =>
        (await session.text("plain")) === "  XYhello world")
    expect(await session.text("plain")).toBe("  XYhello world")

    await session.press(Key.ESCAPE)
    await session.waitForMode("input")
    await session.execute('document.getElementById("plain").setSelectionRange(3, 3)')
    await session.press("A")
    await session.waitForMode("insert")
    await session.press("Z")
    await session.waitFor("the appended text", async () =>
        (await session.text("plain")) === "  XYhello worldZ")
    expect(await session.text("plain")).toBe("  XYhello worldZ")
})

test("I inserts at the line start and A appends before trailing breaks in rich text", async () => {
    await open("rich")
    await session.execute(`
        const editor = document.getElementById("rich")
        editor.innerHTML = '<p>para text</p><p>Board with data<br><br class="ProseMirror-trailingBreak">${zwsp}</p>'
        const text = editor.querySelector("p").firstChild
        document.getSelection().setBaseAndExtent(text, 5, text, 5)
    `)
    await session.press("I")
    await session.waitForMode("insert")
    await session.press("Q")
    await session.waitFor("the inserted text", async () =>
        (await session.texts("rich", "p"))[0] === "Qpara text")
    expect((await session.texts("rich", "p"))[0]).toBe("Qpara text")

    await session.press(Key.ESCAPE)
    await session.waitForMode("input")
    await session.execute(`
        const text = document.querySelectorAll("#rich p")[1].firstChild
        document.getSelection().setBaseAndExtent(text, 2, text, 2)
    `)
    await session.press("A")
    await session.waitForMode("insert")
    await session.press("!")
    await session.waitFor("the appended text", async () =>
        (await session.html("rich")).includes(`Board with data!<br><br class="ProseMirror-trailingBreak">${zwsp}`))
    expect(await session.html("rich")).toContain(
        `Board with data!<br><br class="ProseMirror-trailingBreak">${zwsp}`,
    )
})
