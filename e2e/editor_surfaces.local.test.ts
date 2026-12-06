import { EditorSession } from "./editor_session"
import { EditorPages } from "./editor_fixture"

jest.setTimeout(35000)

// The editor commands must behave on the surfaces Firefox actually exposes,
// not only on the plain textarea and contenteditable fixtures used by the
// behaviour suites. This matrix covers ordinary text controls, search, the
// contenteditable variants, and controls whose selection API is unavailable
// (email/number) where the only safe outcome is a graceful decline.

const pages = new EditorPages({
    "/": `<!doctype html>
        <input id="text" type="text">
        <input id="search" type="search">
        <input id="email" type="email">
        <input id="number" type="number">
        <textarea id="textarea"></textarea>
        <div contenteditable="true" id="rich"></div>
        <div contenteditable="plaintext-only" id="plaintext"></div>`,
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

const setText = (id: string, text: string, offset = 0) => session.execute(`
    const editor = document.getElementById(${JSON.stringify(id)})
    if (editor instanceof HTMLInputElement || editor instanceof HTMLTextAreaElement) {
        editor.value = ${JSON.stringify(text)}
        editor.setSelectionRange(${offset}, ${offset})
        editor.focus()
    } else {
        editor.textContent = ${JSON.stringify(text)}
        const textNode = editor.firstChild
        document.getSelection().setBaseAndExtent(textNode, ${offset}, textNode, ${offset})
    }
    return true
`)

const caretOffset = (id: string) => session.execute<number>(`
    const editor = document.getElementById(${JSON.stringify(id)})
    if (editor instanceof HTMLInputElement || editor instanceof HTMLTextAreaElement)
        return editor.selectionStart
    const selection = document.getSelection()
    const range = document.createRange()
    range.selectNodeContents(editor)
    range.setEnd(selection.focusNode, selection.focusOffset)
    return range.toString().length
`)

async function openControl(id: string) {
    await session.config({
        x: "vim.delete_under_caret",
        w: "vim.forward_word",
        D: "vim.delete_to_line_end",
        i: "mode insert",
    })
    await session.open(pages.url("/"), id)
}

const workingControls = ["text", "search", "textarea", "rich", "plaintext"]

test.each(workingControls)(
    "x deletes the character under the caret in %s",
    async id => {
        await openControl(id)
        await setText(id, "alpha")
        await session.press("x")
        await session.waitFor("the first character to be deleted", async () =>
            (await session.text(id)) === "lpha")
        expect(await session.text(id)).toBe("lpha")
    },
)

test.each(workingControls)(
    "w moves to the next word start in %s",
    async id => {
        await openControl(id)
        await setText(id, "alpha beta gamma")
        await session.press("w")
        await session.waitFor("the caret to reach beta", async () =>
            (await caretOffset(id)) === 6)
        expect(await caretOffset(id)).toBe(6)
    },
)

test.each(["text", "search", "textarea", "rich", "plaintext"])(
    "D deletes to the line end in %s",
    async id => {
        await openControl(id)
        await setText(id, "alpha beta", 2)
        await session.press("D")
        await session.waitFor("the line rest to be deleted", async () =>
            (await session.text(id)) === "al")
        expect(await session.text(id)).toBe("al")
    },
)

test("D deletes to the logical line end in a textarea", async () => {
    await openControl("textarea")
    await setText("textarea", "alpha beta\ngamma", 2)
    await session.press("D")
    await session.waitFor("the line rest to be deleted", async () =>
        (await session.text("textarea")) === "al\ngamma")
    expect(await session.text("textarea")).toBe("al\ngamma")
})

test.each(["email", "number"])(
    "%s controls use the type-swap workaround and restore their type",
    async id => {
        await openControl(id)
        await session.execute(`
            const editor = document.getElementById(${JSON.stringify(id)})
            editor.value = "123"
            editor.focus()
            return true
        `)
        // These types do not expose a selection API; the editor temporarily
        // changes the type to text, as it does for #1209's email login field.
        expect(await session.execute<string>(
            `return document.getElementById(${JSON.stringify(id)}).type`)).toBe(id)
        await session.press("x")
        await session.waitFor("the first character to be deleted", async () =>
            (await session.text(id)) === "23")
        expect(await session.text(id)).toBe("23")
        expect(await session.execute<string>(
            `return document.getElementById(${JSON.stringify(id)}).type`)).toBe(id)
        expect(await session.selection(id)).toMatchObject({ start: null, end: null })
        await session.press("D")
        await session.waitFor("the line rest to be deleted", async () =>
            (await session.text(id)) === "")
        expect(await session.text(id)).toBe("")
        expect(await session.execute<string>(
            `return document.getElementById(${JSON.stringify(id)}).type`)).toBe(id)
    },
)

test("a plaintext-only editor accepts text without gaining markup", async () => {
    await openControl("plaintext")
    await setText("plaintext", "plain", 5)
    await session.press("i")
    await session.waitForMode("insert")
    await session.press("X")
    await session.waitFor("the inserted text", async () =>
        (await session.text("plaintext")) === "plainX")
    expect(await session.text("plaintext")).toBe("plainX")
    expect(await session.html("plaintext")).not.toContain("<")
})
