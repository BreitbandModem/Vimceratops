import { Key } from "selenium-webdriver"
import { EditorSession } from "./editor_session"
import { EditorPages } from "./editor_fixture"

jest.setTimeout(35000)

// f/t/F/T complete a pending d/c/y operator: dfx deletes through the
// found character, dtx up to it, dFx/dTx do the same backwards. The
// ordinary one-key capture is reused; Escape or a non-character key
// cancels the operator as well as the capture.

const pages = new EditorPages({
    "/": `<!doctype html>
        <div contenteditable="true" id="rich">
            <p id="line">alpha beta gamma</p>
            <p id="adj">axb</p>
            <p id="miss">abc</p>
            <p id="esc">abc</p>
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

async function openEditor(id = "rich") {
    await session.config(
        {
            d: "vim.operator_start d",
            c: "vim.operator_start c",
            y: "vim.operator_start y",
            x: "vim.delete_under_caret",
            p: "vim.put_after",
            P: "vim.put_before",
        },
        { inputmodeblockunmapped: "true" },
    )
    await session.open(pages.url("/"), id)
}

const place = (id: string, offset: number) => session.execute(`
    const node = document.getElementById(${JSON.stringify(id)}).firstChild
    document.getSelection().setBaseAndExtent(node, ${offset}, node, ${offset})
    return true
`)

const lineText = (id: string) => session.execute<string>(`
    return document.getElementById(${JSON.stringify(id)}).textContent.replace(/\\u00a0/g, " ")
`)

const waitForLine = async (id: string, expected: string) => {
    await session.waitFor(`#${id} to become ${JSON.stringify(expected)}`, async () =>
        (await lineText(id)) === expected)
    expect(await lineText(id)).toBe(expected)
}

const startOperator = async (key: "c" | "d" | "y") => {
    await session.press(key)
    await session.waitForMode("editoroperator")
}

const startCapture = async (key: "f" | "t" | "F" | "T") => {
    await session.press(key)
    await session.waitForMode("editorchar")
}

test("dfx deletes through the character in rich text", async () => {
    await openEditor()
    await place("line", 0)
    await startOperator("d")
    await startCapture("f")
    await session.press("a")
    await session.waitForMode("input")
    await waitForLine("line", " beta gamma")
})

test("dtx deletes up to the character", async () => {
    await openEditor()
    await place("line", 0)
    await startOperator("d")
    await startCapture("t")
    await session.press("a")
    await session.waitForMode("input")
    await waitForLine("line", "a beta gamma")
})

test("dfx with the target adjacent deletes both characters, as Vim", async () => {
    await openEditor()
    await place("adj", 0)
    await startOperator("d")
    await startCapture("f")
    await session.press("x")
    await session.waitForMode("input")
    await waitForLine("adj", "b")
})

test("dFx deletes backwards through the character", async () => {
    await openEditor()
    await place("line", 9)
    await startOperator("d")
    await startCapture("F")
    await session.press("a")
    await session.waitForMode("input")
    await waitForLine("line", "alph gamma")
})

test("dTx deletes backwards up to the character", async () => {
    await openEditor()
    await place("line", 9)
    await startOperator("d")
    await startCapture("T")
    await session.press("a")
    await session.waitForMode("input")
    await waitForLine("line", "alpha gamma")
})

test("yfx yanks the same range and leaves the caret alone", async () => {
    await openEditor()
    await place("line", 0)
    await startOperator("y")
    await startCapture("f")
    await session.press("a")
    await session.waitForMode("input")
    // Nothing deleted, and P pastes the yanked "alpha" at the caret.
    expect(await lineText("line")).toBe("alpha beta gamma")
    await session.press("P")
    await waitForLine("line", "alphaalpha beta gamma")
})

test("cfx deletes the range and enters insert mode at its start", async () => {
    await openEditor()
    await place("line", 0)
    await startOperator("c")
    await startCapture("f")
    await session.press("a")
    await session.waitForMode("insert")
    await session.press("X")
    await waitForLine("line", "X beta gamma")
})

test("dtx with the target adjacent aborts and cancels the operator", async () => {
    await openEditor()
    await place("adj", 0)
    await startOperator("d")
    await startCapture("t")
    await session.press("x")
    await session.waitForMode("input")
    expect(await lineText("adj")).toBe("axb")
    // The abort returned to input mode with no operator pending.
    await session.press("x")
    await waitForLine("adj", "xb")
})

test("a missing target aborts and cancels the operator", async () => {
    await openEditor()
    await place("miss", 0)
    await startOperator("d")
    await startCapture("f")
    await session.press("z")
    await session.waitForMode("input")
    expect(await lineText("miss")).toBe("abc")
    await session.press("x")
    await waitForLine("miss", "bc")
})

test("Escape cancels both the capture and the pending operator", async () => {
    await openEditor()
    await place("esc", 0)
    await startOperator("d")
    await startCapture("f")
    await session.press(Key.ESCAPE)
    await session.waitForMode("input")
    expect(await lineText("esc")).toBe("abc")
    await session.press("x")
    await waitForLine("esc", "bc")
})

test("dfx works in a textarea", async () => {
    await openEditor("plain")
    await session.execute(`
        const editor = document.getElementById("plain")
        editor.value = "alpha beta"
        editor.setSelectionRange(0, 0)
        return true
    `)
    await startOperator("d")
    await startCapture("f")
    await session.press("a")
    await session.waitForMode("input")
    await session.waitFor("textarea edit", async () =>
        (await session.text("plain")) === " beta")
    expect(await session.text("plain")).toBe(" beta")
})
