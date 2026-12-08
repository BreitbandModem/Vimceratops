import { existsSync, readFileSync } from "fs"
import { join } from "path"
import { By, Key } from "selenium-webdriver"
import { EditorSession } from "./editor_session"
import { EditorPages } from "./editor_fixture"

jest.setTimeout(45000)

// Model-faithful sandboxes for the editors behind the sites we care about:
// Jira's ProseMirror/ADF schema, Discord's Slate, and a Quill composer like
// Slack's. The assertions read the editor's own model, not just the DOM.

const bundleNames = [
    "prosemirror-jira.js",
    "quill-slack.js",
    "slate-discord.js",
]
const hasSandboxes = bundleNames.every(name =>
    existsSync(join(__dirname, "sandboxes", "dist", name)),
)
if (!hasSandboxes)
    console.warn(
        "Editor sandboxes are not built; run `yarn build:sandboxes` (see e2e_tests/sandboxes/README.md).",
    )

const bundle = (name: string): string => {
    const file = join(__dirname, "sandboxes", "dist", name)
    return readFileSync(file, "utf8").replace(/<\/script/gi, "<\\/script")
}

const pages = hasSandboxes
    ? new EditorPages({
          "/jira": `<!doctype html><div id="editor"></div><script>${bundle("prosemirror-jira.js")}</script>`,
          "/slack": `<!doctype html><div id="editor"></div><script>${bundle("quill-slack.js")}</script>`,
          "/discord": `<!doctype html><div id="editor"></div><script>${bundle("slate-discord.js")}</script>`,
      })
    : undefined

let session: EditorSession
const sandboxTest = hasSandboxes ? test : test.skip

beforeAll(async () => {
    if (!hasSandboxes) return
    await pages.listen()
    session = await EditorSession.start()
})
afterAll(async () => {
    if (!hasSandboxes) return
    await session.stop()
    await pages.close()
})
afterEach(async () => {
    if (hasSandboxes) await session.reset()
})

async function openSandbox(path: string, id: string, host?: string) {
    if (!pages) throw new Error("Editor sandboxes are not built")
    await session.config(
        {
            h: "vim.backward_char",
            l: "vim.forward_char",
            w: "vim.forward_word",
            b: "vim.backward_word",
            x: "vim.delete_under_caret",
            d: "vim.operator_start d",
            c: "vim.operator_start c",
            i: "mode insert",
            v: "mode editorvisual",
            V: "vim.visual_line_start",
            u: "vim.undo",
            R: "vim.redo",
        },
        { inputmodeblockunmapped: "true" },
    )
    const url = pages.url(path)
    await session.driver.get(
        host ? url.replace("127.0.0.1", host) : url)
    await session.waitFor(`${path} to boot`, () =>
        session.execute<boolean>("return Boolean(window.ready)"), 15000)
    await session.driver.findElement(By.id(id)).click()
    await session.press(Key.F8)
    await session.waitForMode("input")
}

async function place(needle: string, offset = 0) {
    const placed = await session.execute<boolean>(
        `return window.placeAt(${JSON.stringify(needle)}, ${offset})`,
    )
    expect(placed).toBe(true)
}

const docJSON = () => session.execute<string>("return window.docJSON()")
const docText = () => session.execute<string>("return window.docText()")

const waitForText = async (text: string) => {
    await session.waitFor(`model text ${JSON.stringify(text)}`, async () =>
        (await docText()).includes(text))
}

sandboxTest("Jira's ProseMirror model keeps the span.code mark after x", async () => {
    await openSandbox("/jira", "pm-editor")
    await place("code", 1)
    await session.press("x")
    await waitForText("cde")
    expect(await docText()).not.toContain("code")
    // The mark survives the deletion, as it does in ADF.
    expect(await docJSON()).toContain('"jiraCode"')
})

sandboxTest("Jira's backtick input rule runs through Tridactyl's insert mode", async () => {
    await openSandbox("/jira", "pm-editor")
    await place("here", 4)
    await session.press("i")
    await session.waitForMode("insert")
    await session.press(" `foo`")
    await session.waitFor("the input rule to mark foo", async () => {
        const text = await docText()
        const json = await docJSON()
        return text.includes("foo") && !text.includes("`") && json.includes('"jiraCode"')
    })
    const text = await docText()
    expect(text).toContain("foo")
    expect(text).not.toContain("`")
    expect(await docJSON()).toContain('"jiraCode"')
})

sandboxTest("ci` changes Jira's code mark through the real ProseMirror model", async () => {
    await openSandbox("/jira", "pm-editor")
    await place("code", 0)
    await session.press("c")
    await session.waitForMode("editoroperator")
    await session.press("i", "`")
    await session.waitForMode("insert")
    await session.press("NEW")
    await waitForText("NEW")
    const text = await docText()
    expect(text).not.toContain("code")
    expect(await docJSON()).toContain('"jiraCode"')
})

sandboxTest("Quill keeps its inline code Delta when x deletes a character", async () => {
    await openSandbox("/slack", "editor")
    await place("code", 1)
    await session.press("x")
    await waitForText("cde")
    const json = await docJSON()
    expect(json).toContain('"code":true')
    expect(json).toContain("cde")
})

sandboxTest("Slate accepts page-first deletes through beforeinput", async () => {
    await openSandbox("/discord", "slate-editor")
    await place("code", 0)
    await session.press("d")
    await session.waitForMode("editoroperator")
    await session.press("w")
    await session.waitForMode("input")
    await waitForText("hello world")
    const json = await docJSON()
    expect(json).not.toContain('"code":true')
})

sandboxTest("Slate accepts x through the same beforeinput path", async () => {
    await openSandbox("/discord", "slate-editor")
    await place("code", 1)
    await session.press("x")
    await waitForText("cde")
    expect(await docJSON()).toContain('"code":true')
})

sandboxTest("Jira's own history keys restore text and collapse the caret", async () => {
    // ProseMirror ignores native execCommand and owns undo/redo behind its
    // own Ctrl+Z/Ctrl+Y keymap. Its history restores the pre-edit range, so
    // u/R must both undo and leave a plain caret in normal mode.
    await openSandbox("/jira", "pm-editor", "jira.atlassian.net")
    await place("second item", 3)
    await session.press("x")
    await waitForText("secnd item")

    await session.press("u")
    await waitForText("second item")
    await session.waitFor("undo to leave a collapsed ProseMirror selection",
        async () => {
            const selection = JSON.parse(
                await session.execute<string>("return window.selectionJSON()"),
            )
            return selection.anchor === selection.head
        })

    await session.press("R")
    await waitForText("secnd item")
    await session.waitFor("redo to leave a collapsed ProseMirror selection",
        async () => {
            const selection = JSON.parse(
                await session.execute<string>("return window.selectionJSON()"),
            )
            return selection.anchor === selection.head
        })
})
