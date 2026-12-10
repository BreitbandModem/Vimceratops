import { existsSync, readFileSync } from "fs"
import { join } from "path"
import { By, Key } from "selenium-webdriver"
import { EditorSession } from "./editor_session"
import { EditorPages } from "./editor_fixture"
import { bundleFile, SANDBOXES, Sandbox } from "./sandboxes/registry"

jest.setTimeout(60000)

// One generic command matrix runs against every sandbox in the registry;
// editor-specific model assertions stay as separate cases keyed by id.
// The sandboxes are model-faithful stand-ins, not clones of Jira, Slack or
// Discord: they run the real framework and schema, and the assertions read
// the editor's own model, not just the DOM.

/** The shared fixture. `reset()` turns this into paragraphs/lines in every
 * sandbox so one expected string works everywhere. */
const CANONICAL = "alpha beta gamma\nsecond line\nthird line"

const HEAVY = process.env.SANDBOX_HEAVY === "1"
const active = SANDBOXES.filter(sandbox => HEAVY || !sandbox.heavy)
const missing = active.filter(sandbox =>
    !existsSync(join(__dirname, "sandboxes", "dist", bundleFile(sandbox))))
const ready = missing.length === 0
if (!ready)
    console.warn(
        "Editor sandboxes are not built; run `npm run build:sandboxes` (see e2e/sandboxes/README.md).",
    )

const bundle = (sandbox: Sandbox): string => {
    const file = join(__dirname, "sandboxes", "dist", bundleFile(sandbox))
    return readFileSync(file, "utf8").replace(/<\/script/gi, "<\\/script")
}

const sandboxPages = ready
    ? Object.fromEntries(active.map(sandbox => [
          sandbox.page,
          // The frameworks rely on pre-wrap to keep adjacent spaces when
          // typing into a change, as their bundled skins do.
          `<!doctype html><style>[contenteditable]{white-space:pre-wrap}</style>` +
              `<div id="editor"></div><script>${bundle(sandbox)}</script>`,
      ]))
    : {}
/** Editors with skins or workers get their directory at /assets/<id>/. */
const sandboxAssets = ready
    ? Object.fromEntries(
          active
              .filter(sandbox => sandbox.assets)
              .map(sandbox => [
                  `/assets/${sandbox.id}/`,
                  join(__dirname, "sandboxes", sandbox.assets!),
              ]),
      )
    : {}
const pages = ready ? new EditorPages(sandboxPages, sandboxAssets) : undefined

let session: EditorSession
const sandboxTest = ready ? test : test.skip

const EDITOR_MAPS = {
    h: "vim.backward_char",
    l: "vim.forward_char",
    w: "vim.forward_word",
    b: "vim.backward_word",
    x: "vim.delete_under_caret",
    d: "vim.operator_start d",
    c: "vim.operator_start c",
    y: "vim.operator_start y",
    p: "vim.put_after",
    P: "vim.put_before",
    o: "vim.open_below",
    O: "vim.open_above",
    i: "mode insert",
    v: "mode editorvisual",
    V: "vim.visual_line_start",
    u: "vim.undo",
    R: "vim.redo",
}

beforeAll(async () => {
    if (!ready) return
    await pages!.listen()
    session = await EditorSession.start()
})
afterAll(async () => {
    if (!ready) return
    printSummary()
    await session.stop()
    await pages!.close()
})
afterEach(async () => {
    if (ready) await session.reset()
})

/** Click the shared mount; the editable child takes focus. */
async function openSandbox(sandbox: Sandbox): Promise<void> {
    if (!pages) throw new Error("Editor sandboxes are not built")
    await session.config(EDITOR_MAPS, { inputmodeblockunmapped: "true" })
    const url = pages.url(sandbox.page)
    await session.driver.get(
        sandbox.host ? url.replace("127.0.0.1", sandbox.host) : url)
    await session.waitFor(`${sandbox.id} to boot`, () =>
        session.execute<boolean>("return Boolean(window.ready)"), 15000)
    expect(await session.execute<string>("return window.kind"))
        .toBe(sandbox.kind)
    await session.driver.findElement(By.id(sandbox.editor ?? "editor")).click()
    await session.press(Key.F8)
    await session.waitForMode("input")
}

function sandbox(id: string): Sandbox {
    const found = active.find(candidate => candidate.id === id)
    if (!found) throw new Error(`Sandbox ${id} is not active`)
    return found
}

async function place(needle: string, offset = 0): Promise<void> {
    const placed = await session.execute<boolean>(
        `return window.placeAt(${JSON.stringify(needle)}, ${offset})`,
    )
    expect(placed).toBe(true)
}

/** The editors end their text differently (Quill keeps a trailing newline);
 * strip one so the matrix has a single expected string. */
const normalize = (text: string): string => text.replace(/\n$/, "")

const docText = async (): Promise<string> =>
    normalize(await session.execute<string>("return window.docText()"))
const docJSON = (): Promise<string> =>
    session.execute<string>("return window.docJSON()")
const selectionJSON = (): Promise<string> =>
    session.execute<string>("return window.selectionJSON()")

const waitForText = async (text: string, timeout = 5000): Promise<void> => {
    await session.waitFor(`model text ${JSON.stringify(text)}`, async () =>
        (await docText()).includes(text), timeout)
}

/** Known failures are expected to miss the model update; a short wait keeps
 * the matrix from spending five seconds per recorded gap. */
let knownCase = false

const expectText = async (
    text: string,
    timeout = knownCase ? 1500 : 5000,
): Promise<void> => {
    await session.waitFor(
        `model text to equal ${JSON.stringify(text)}`,
        async () => (await docText()) === text,
        timeout,
    )
    expect(await docText()).toBe(text)
}

async function resetDocument(text: string): Promise<void> {
    const reset = await session.execute<boolean>(
        `return window.reset(${JSON.stringify(text)})`)
    expect(reset).toBe(true)
}

/** Select `needle` in the DOM, then send the press/release pair the guest's
 * mouse handlers listen for. The editors sync their model from the DOM
 * selection, so this exercises the same path as a real drag. */
async function mouseSelect(needle: string, id: string): Promise<void> {
    const selected = await session.execute<boolean>(`
        return (() => {
            const editor = document.getElementById(${JSON.stringify(id)})
            const target = editor.isContentEditable
                ? editor
                : editor.querySelector('[contenteditable="true"]') || editor
            const walker = document.createTreeWalker(target, NodeFilter.SHOW_TEXT)
            let node
            while ((node = walker.nextNode())) {
                const index = node.textContent.indexOf(${JSON.stringify(needle)})
                if (index < 0) continue
                document.getSelection().setBaseAndExtent(
                    node, index, node, index + ${needle.length})
                target.dispatchEvent(new MouseEvent("mousedown", {
                    bubbles: true, button: 0,
                }))
                target.dispatchEvent(new MouseEvent("mouseup", {
                    bubbles: true, button: 0,
                }))
                return true
            }
            return false
        })()
    `)
    expect(selected).toBe(true)
}

interface MatrixCase {
    id: string
    run: (editor: Sandbox) => Promise<void>
}

const MATRIX: MatrixCase[] = [
    {
        id: "x",
        run: async () => {
            await place("beta", 0)
            await session.press("x")
            await session.waitForMode("input")
            await expectText("alpha eta gamma\nsecond line\nthird line")
        },
    },
    {
        id: "3x",
        run: async () => {
            await place("beta", 0)
            await session.pressWithPause(["3", "x"])
            await session.waitForMode("input")
            await expectText("alpha a gamma\nsecond line\nthird line")
        },
    },
    {
        id: "r",
        run: async () => {
            await place("beta", 0)
            await session.press("r")
            await session.waitForMode("editorchar")
            await session.press("z")
            await session.waitForMode("input")
            await expectText("alpha zeta gamma\nsecond line\nthird line")
        },
    },
    {
        id: "D",
        run: async () => {
            await place("beta", 0)
            await session.press("D")
            await session.waitForMode("input")
            await expectText("alpha \nsecond line\nthird line")
        },
    },
    {
        id: "dd",
        run: async () => {
            await place("beta", 0)
            await session.press("d")
            await session.waitForMode("editoroperator")
            await session.press("d")
            await session.waitForMode("input")
            await expectText("second line\nthird line")
        },
    },
    {
        id: "2dd",
        run: async () => {
            await place("beta", 0)
            await session.pressWithPause(["2", "d", "d"])
            await session.waitForMode("input")
            await expectText("third line")
        },
    },
    {
        id: "diw",
        run: async () => {
            await place("beta", 0)
            await session.press("d")
            await session.waitForMode("editoroperator")
            await session.pressWithPause(["i", "w"])
            await session.waitForMode("input")
            await expectText("alpha  gamma\nsecond line\nthird line")
        },
    },
    {
        id: "ciw",
        run: async () => {
            await place("beta", 0)
            await session.press("c")
            await session.waitForMode("editoroperator")
            await session.pressWithPause(["i", "w"])
            await session.waitForMode("insert")
            await session.press("NEW")
            await session.press(Key.ESCAPE)
            await session.waitForMode("input")
            await expectText("alpha NEW gamma\nsecond line\nthird line")
        },
    },
    {
        id: "yiw",
        run: async () => {
            await place("beta", 0)
            await session.press("y")
            await session.waitForMode("editoroperator")
            await session.pressWithPause(["i", "w"])
            await session.waitForMode("input")
            await session.press("p")
            await session.waitForMode("input")
            await expectText("alpha betabeta gamma\nsecond line\nthird line")
        },
    },
    {
        id: "p",
        run: async () => {
            await place("beta", 0)
            await session.press("y")
            await session.waitForMode("editoroperator")
            await session.press("y")
            await session.waitForMode("input")
            await session.press("p")
            await session.waitForMode("input")
            await expectText(
                "alpha beta gamma\nalpha beta gamma\nsecond line\nthird line")
        },
    },
    {
        id: "u",
        run: async () => {
            await place("beta", 0)
            await session.press("x")
            await session.waitForMode("input")
            await expectText("alpha eta gamma\nsecond line\nthird line")
            await session.press("u")
            await session.waitForMode("input")
            await expectText(CANONICAL)
            await session.press("R")
            await session.waitForMode("input")
            await expectText("alpha eta gamma\nsecond line\nthird line")
        },
    },
    {
        id: "visual",
        run: async () => {
            await place("beta", 0)
            await session.press("v")
            await session.waitForMode("editorvisual")
            await session.press("w")
            await session.press("d")
            await session.waitForMode("input")
            await expectText("alpha gamma\nsecond line\nthird line")
        },
    },
    {
        id: "mouse",
        run: async editor => {
            await place("beta", 0)
            await mouseSelect("beta", editor.editor ?? "editor")
            await session.waitForMode("editorvisual")
            await session.press("d")
            await session.waitForMode("input")
            await expectText("alpha  gamma\nsecond line\nthird line")
        },
    },
]

const matrixIds = MATRIX.map(testCase => testCase.id)
for (const editor of active)
    for (const knownFailure of editor.knownFailures ?? [])
        if (!matrixIds.includes(knownFailure))
            console.warn(
                `Sandbox ${editor.id} lists unknown matrix case ${knownFailure}`)

type Outcome = "ok" | "xfail" | "fail"
const outcomes: Record<string, Record<string, Outcome>> = {}

function matrixTest(editor: Sandbox, testCase: MatrixCase): void {
    const known = editor.knownFailures?.includes(testCase.id) ?? false
    sandboxTest(`${editor.id} matrix: ${testCase.id}`, async () => {
        // Boot failures are infrastructure, not command semantics: keep them
        // outside the knownFailures catch so they cannot hide as an xfail.
        await openSandbox(editor)
        await resetDocument(CANONICAL)
        const row = (outcomes[editor.id] ??= {})
        knownCase = known
        try {
            let passed = false
            try {
                await testCase.run(editor)
                passed = true
            } catch (error) {
                if (!known) {
                    row[testCase.id] = "fail"
                    throw error
                }
                row[testCase.id] = "xfail"
            }
            if (passed) {
                row[testCase.id] = "ok"
                if (known)
                    throw new Error(
                        `${editor.id} "${testCase.id}" is listed in knownFailures but now passes; remove it from registry.ts.`,
                    )
            }
        } finally {
            knownCase = false
        }
    })
}

for (const editor of active)
    for (const testCase of MATRIX) matrixTest(editor, testCase)

/** Print the matrix as a table after the suite: it is the bug list. */
function printSummary(): void {
    const table = active.map(editor => [
        editor.id,
        ...matrixIds.map(id => outcomes[editor.id]?.[id] ?? ".."),
    ])
    const headers = ["editor", ...matrixIds]
    const widths = headers.map((header, column) =>
        Math.max(header.length, ...table.map(row => row[column].length)))
    const line = (row: string[]): string =>
        row.map((cell, column) => cell.padEnd(widths[column])).join(" ").trimEnd()
    console.log("\nSandbox matrix (ok / xfail / fail / .. not run):")
    console.log(line(headers))
    for (const row of table) console.log(line(row))
}

// --- Editor-specific model assertions, keyed by registry id ---------------

/** Slack's app behaviour around the composer: a plain Enter posts and clears
 * the message, while Shift+Enter is the line break Quill inserts itself. The
 * sandboxes model editor frameworks, not site chrome, so the harness adds it. */
async function slackSendsOnEnter(): Promise<void> {
    await session.execute(`
        window.sent = []
        window.sentCount = () => window.sent.length
        document.getElementById("editor").addEventListener("keydown", event => {
            if (event.key !== "Enter" || event.shiftKey) return
            event.preventDefault()
            event.stopImmediatePropagation()
            window.sent.push(window.quill.getText().replace(/\\n$/, ""))
            window.quill.setText("")
            window.quill.setSelection(0, 0, "silent")
        }, true)
        return true
    `)
}

sandboxTest("Jira's ProseMirror model keeps the span.code mark after x", async () => {
    await openSandbox(sandbox("prosemirror"))
    await place("code", 1)
    await session.press("x")
    await waitForText("cde")
    expect(await docText()).not.toContain("code")
    // The mark survives the deletion, as it does in ADF.
    expect(await docJSON()).toContain('"jiraCode"')
})

sandboxTest("Jira's backtick input rule runs through Tridactyl's insert mode", async () => {
    await openSandbox(sandbox("prosemirror"))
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
    await openSandbox(sandbox("prosemirror"))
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
    await openSandbox(sandbox("quill"))
    await place("code", 1)
    await session.press("x")
    await waitForText("cde")
    const json = await docJSON()
    expect(json).toContain('"code":true')
    expect(json).toContain("cde")
})

sandboxTest("Slate accepts page-first deletes through beforeinput", async () => {
    await openSandbox(sandbox("slate"))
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
    await openSandbox(sandbox("slate"))
    await place("code", 1)
    await session.press("x")
    await waitForText("cde")
    expect(await docJSON()).toContain('"code":true')
})

sandboxTest("Jira's own history keys restore text and collapse the caret", async () => {
    // ProseMirror ignores native execCommand and owns undo/redo behind its
    // own Ctrl+Z/Ctrl+Y keymap. Its history restores the pre-edit range, so
    // u/R must both undo and leave a plain caret in normal mode.
    await openSandbox(sandbox("prosemirror"))
    await place("second item", 3)
    await session.press("x")
    await waitForText("secnd item")

    await session.press("u")
    await waitForText("second item")
    await session.waitFor("undo to leave a collapsed ProseMirror selection",
        async () => {
            const selection = JSON.parse(await selectionJSON())
            return selection.anchor === selection.head
        })

    await session.press("R")
    await waitForText("secnd item")
    await session.waitFor("redo to leave a collapsed ProseMirror selection",
        async () => {
            const selection = JSON.parse(await selectionJSON())
            return selection.anchor === selection.head
        })
})

sandboxTest("o opens a line in a Slack composer without sending", async () => {
    await openSandbox(sandbox("quill"))
    await slackSendsOnEnter()
    await place("world", 3)
    await session.press("o")
    await session.waitForMode("insert")
    await session.press("NEW")
    await waitForText("NEW")
    expect(await session.execute<number>("return window.sentCount()")).toBe(0)
})

sandboxTest("O opens a line above in a Slack composer without sending", async () => {
    await openSandbox(sandbox("quill"))
    await slackSendsOnEnter()
    await place("second line", 0)
    await session.press("O")
    await session.waitForMode("insert")
    await session.press("NEW")
    await waitForText("NEW")
    expect(await session.execute<number>("return window.sentCount()")).toBe(0)
})

sandboxTest("linewise p in a Slack composer does not send", async () => {
    await openSandbox(sandbox("quill"))
    await slackSendsOnEnter()
    await place("second line", 0)
    await session.press("y")
    await session.waitForMode("editoroperator")
    await session.press("y")
    await session.press("p")
    await waitForText("second line\nsecond line")
    expect(await session.execute<number>("return window.sentCount()")).toBe(0)
})
