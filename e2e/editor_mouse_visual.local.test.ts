import { EditorSession } from "./editor_session"
import { EditorPages } from "./editor_fixture"

jest.setTimeout(35000)

const pages = new EditorPages({
    "/": `<!doctype html>
        <div contenteditable="true" id="rich"><div><strong>alpha</strong> beta</div></div>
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

const fieldMode = () =>
    session.execute<string | null>(
        "return document.documentElement.dataset.vimceratopsFieldMode ?? null",
    )

async function openEditor(id: string): Promise<void> {
    await session.config({})
    await session.open(pages.url("/"), id)
}

/** Install a selection, then dispatch the press/release pair the guest's
 * mouse handlers listen for. Synthetic events keep the selected range
 * deterministic across headless Firefox runs. */
function mouseSelection(id: string, install: string): Promise<unknown> {
    return session.execute(`
        (() => {
            {
                ${install}
            }
            const editor = document.getElementById(${JSON.stringify(id)})
            editor.dispatchEvent(new MouseEvent("mousedown", {
                bubbles: true, button: 0,
            }))
            editor.dispatchEvent(new MouseEvent("mouseup", {
                bubbles: true, button: 0,
            }))
            return true
        })()
    `)
}

test("a mouse selection in normal mode enters visual and d deletes it", async () => {
    await openEditor("rich")
    const before = await session.html("rich")

    await mouseSelection("rich", `
        const editor = document.getElementById("rich")
        const text = editor.querySelector("strong").firstChild
        document.getSelection().setBaseAndExtent(text, 0, text, 5)
    `)
    await session.waitForMode("visual")
    expect(
        await session.execute<string>('return document.getSelection().toString()'),
    ).toBe("alpha")

    await session.press("d")
    await session.waitForText("rich", " beta")
    expect(await session.execute<boolean>('return document.execCommand("undo")')).toBe(true)
    expect(await session.html("rich")).toBe(before)
})

test("a mouse selection in a textarea enters visual and d deletes it", async () => {
    await openEditor("plain")

    await mouseSelection("plain", `
        const editor = document.getElementById("plain")
        editor.value = "hello world"
        editor.focus()
        editor.setSelectionRange(6, 11)
    `)
    await session.waitForMode("visual")

    await session.press("d")
    await session.waitForText("plain", "hello ")
})

test("a backward mouse selection is deleted from the same range", async () => {
    await openEditor("plain")

    await mouseSelection("plain", `
        const editor = document.getElementById("plain")
        editor.value = "hello world"
        editor.focus()
        editor.setSelectionRange(0, 5, "backward")
    `)
    await session.waitForMode("visual")

    await session.press("d")
    await session.waitForText("plain", " world")
})

test("a mouse selection in insert mode stays insert", async () => {
    await openEditor("plain")
    await session.press("i")
    await session.waitForMode("insert")

    await mouseSelection("plain", `
        const editor = document.getElementById("plain")
        editor.value = "hello world"
        editor.focus()
        editor.setSelectionRange(6, 11)
    `)

    expect(await fieldMode()).toBe("insert")
})

test("a mouse click with no selection leaves normal mode alone", async () => {
    await openEditor("plain")

    await mouseSelection("plain", `
        const editor = document.getElementById("plain")
        editor.value = "hello"
        editor.focus()
        editor.setSelectionRange(2, 2)
    `)

    expect(await fieldMode()).toBe("normal")
})

test("clicking to collapse a visual selection returns to normal", async () => {
    await openEditor("plain")

    await mouseSelection("plain", `
        const editor = document.getElementById("plain")
        editor.value = "hello"
        editor.focus()
        editor.setSelectionRange(0, 5)
    `)
    await session.waitForMode("visual")

    await mouseSelection("plain", `
        const editor = document.getElementById("plain")
        editor.setSelectionRange(2, 2)
    `)
    await session.waitForMode("normal")
})

test("a real mouse drag enters visual mode", async () => {
    await openEditor("rich")
    const box = await session.execute<{
        x1: number
        x2: number
        y: number
    }>(`
        const text = document.querySelector("#rich strong").firstChild
        const range = document.createRange()
        range.setStart(text, 0)
        range.setEnd(text, text.textContent.length)
        const rect = range.getBoundingClientRect()
        return {
            x1: rect.left + 1,
            x2: rect.right - 1,
            y: rect.top + rect.height / 2,
        }
    `)

    await session.driver.actions()
        .move({ x: Math.round(box.x1), y: Math.round(box.y) })
        .press()
        .move({ x: Math.round(box.x2), y: Math.round(box.y) })
        .release()
        .perform()

    await session.waitForMode("visual")
    expect(
        (await session.execute<string>(
            'return document.getSelection().toString()',
        )).length,
    ).toBeGreaterThan(0)
})
