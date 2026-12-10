import { existsSync, readFileSync } from "fs"
import { join } from "path"
import { By, Key } from "selenium-webdriver"
import { EditorSession } from "./editor_session"
import { EditorPages } from "./editor_fixture"
import { bundleFile, SANDBOXES, Sandbox } from "./sandboxes/registry"

jest.setTimeout(60000)

// One generic command matrix runs against every sandbox in the registry;
// editor-specific model assertions stay as separate cases keyed by id.
// The sandboxes are model-faithful stand-ins, not clones of Jira, Slack,
// Discord or Datadog: they run the real framework and schema, or reproduce a
// captured DOM shape, and the assertions read the editor's own model, not
// just the DOM.

/** The shared fixture. `reset()` turns this into paragraphs/lines in every
 * sandbox so one expected string works everywhere. A sandbox that only has
 * one logical line (a query bar) sets its own `fixture`. */
const CANONICAL = "alpha beta gamma\nsecond line\nthird line"

/** The fixture for the case currently running. */
let canonical = CANONICAL

const fixtureLines = (): string[] => canonical.split("\n")
const firstLine = (): string => fixtureLines()[0]
const editFirstLine = (edit: (line: string) => string): string =>
    [edit(firstLine()), ...fixtureLines().slice(1)].join("\n")
const dropLines = (count: number): string =>
    fixtureLines().slice(count).join("\n")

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

/** Click the editor's focus target: the root for framework sandboxes, or a
 * safe text leaf for editors whose centre is non-editable chrome. */
async function focusEditor(sandbox: Sandbox): Promise<void> {
    const selector = sandbox.focus ?? `#${sandbox.editor ?? "editor"}`
    await session.driver.findElement(By.css(selector)).click()
}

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
    await focusEditor(sandbox)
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
    // Model-owned editors can publish their DOM selection after the model
    // selection changes (ProseMirror waits for its next frame). Let the
    // block model read the new caret before a motion runs.
    await session.execute(
        "return new Promise(resolve => setTimeout(resolve, 200))")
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
const caret = (): Promise<number> =>
    session.execute<number>("return window.caret()")
const range = (): Promise<{ anchor: number; focus: number; text: string }> =>
    session.execute("return window.range()")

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
            const send = target => {
                target.dispatchEvent(new MouseEvent("mousedown", {
                    bubbles: true, button: 0,
                }))
                target.dispatchEvent(new MouseEvent("mouseup", {
                    bubbles: true, button: 0,
                }))
            }
            // Hidden-textarea editors such as Ace and virtualized editors
            // such as CM6 own their selection: the page models the drag,
            // and the events still go to the real input surface so the
            // engine's mouse path runs. The press and release may move the
            // page's caret, so restore the range on both sides of them.
            if (typeof window.selectRange === "function") {
                const active = document.activeElement || editor
                const select = () => window.selectRange(${JSON.stringify(needle)})
                if (!select()) return false
                active.dispatchEvent(new MouseEvent("mousedown", {
                    bubbles: true, button: 0,
                }))
                if (!select()) return false
                active.dispatchEvent(new MouseEvent("mouseup", {
                    bubbles: true, button: 0,
                }))
                return select()
            }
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
                send(target)
                return true
            }
            return false
        })()
    `)
    expect(selected).toBe(true)
}

/** Navigation fixture: punctuation distinguishes Vim words from WORDS. */
const NAV = "alpha beta.gamma delta epsilon\nsecond line\nthird line"
const NAV_AT = (needle: string, from = 0): number => NAV.indexOf(needle, from)
const NAV_LINE0_END = NAV.indexOf("\n")
const NAV_LINE1_START = NAV_AT("second")
const NAV_LINE2_START = NAV_AT("third")

async function resetNav(_editor: Sandbox): Promise<void> {
    // The matrix harness has already focused the editor. Reset only the
    // document: a second click here would land as a double-click and select
    // a word, entering visual mode before the case even starts.
    await resetDocument(NAV)
}

async function expectCaretOffset(expected: number, label: string): Promise<void> {
    // Model-owned editors sync their selection from the DOM on the next
    // turn; give a correct move a moment to surface before failing.
    await session.waitFor(`${label} caret`, async () =>
        (await caret()) === expected, 300).catch(() => undefined)
    const actual = await caret()
    if (actual !== expected)
        throw new Error(`${label}: caret ${actual}, expected ${expected}`)
}

/** Run normal-mode keys from a text position and assert the model caret. */
async function moveTo(
    label: string,
    start: string,
    keys: string[],
    expected: number,
    offset = 0,
): Promise<void> {
    await place(start, offset)
    await session.pressWithPause(keys)
    await session.waitForMode("input")
    await expectCaretOffset(expected, label)
}

interface ExpectedRange {
    focus?: number
    anchor?: number
    text?: string
    /** The selection must not be collapsed. */
    moved?: boolean
}

/** Enter visual/visual-line mode, extend it, and assert the model range. */
async function visualTo(
    label: string,
    start: string,
    keys: string[],
    expected: ExpectedRange,
    offset = 0,
    linewise = false,
): Promise<void> {
    const mode = linewise ? "editorvisualline" : "editorvisual"
    await place(start, offset)
    await session.press(linewise ? "V" : "v")
    await session.waitForMode(mode)
    await session.pressWithPause(keys)
    await session.waitForMode(mode)
    const actual = await range()
    if (expected.anchor !== undefined && actual.anchor !== expected.anchor)
        throw new Error(
            `${label}: anchor ${actual.anchor}, expected ${expected.anchor}`)
    if (expected.focus !== undefined && actual.focus !== expected.focus)
        throw new Error(
            `${label}: focus ${actual.focus}, expected ${expected.focus}`)
    if (expected.text !== undefined && actual.text !== expected.text)
        throw new Error(
            `${label}: text ${JSON.stringify(actual.text)}, expected ${JSON.stringify(expected.text)}`)
    if (expected.moved && actual.anchor === actual.focus)
        throw new Error(`${label}: selection did not move`)
    await session.press(Key.ESCAPE)
    await session.waitForMode("input")
}

/** Complete a d/c/y operator and assert the resulting document text. */
async function operateTo(
    editor: Sandbox,
    label: string,
    start: string,
    keys: string[],
    expected: string,
    offset = 0,
): Promise<void> {
    await resetNav(editor)
    await place(start, offset)
    await session.press(keys[0])
    await session.waitForMode("editoroperator")
    await session.pressWithPause(keys.slice(1))
    await session.waitForMode("input")
    // Linewise deletes can leave an empty leading/trailing block in rich
    // editors; navigation assertions compare the remaining lines.
    const actual = (await docText()).replace(/^\n+|\n+$/g, "")
    if (actual !== expected)
        throw new Error(
            `${label}: text ${JSON.stringify(actual)}, expected ${JSON.stringify(expected)}`)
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
            await expectText(editFirstLine(line => line.replace("beta", "eta")))
        },
    },
    {
        id: "3x",
        run: async () => {
            await place("beta", 0)
            await session.pressWithPause(["3", "x"])
            await session.waitForMode("input")
            await expectText(editFirstLine(line => line.replace("beta", "a")))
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
            await expectText(editFirstLine(line => line.replace("beta", "zeta")))
        },
    },
    {
        id: "D",
        run: async () => {
            await place("beta", 0)
            await session.press("D")
            await session.waitForMode("input")
            await expectText(editFirstLine(line =>
                line.slice(0, line.indexOf("beta"))))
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
            await expectText(dropLines(1))
        },
    },
    {
        id: "2dd",
        run: async () => {
            await place("beta", 0)
            await session.pressWithPause(["2", "d", "d"])
            await session.waitForMode("input")
            await expectText(dropLines(2))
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
            await expectText(editFirstLine(line => line.replace("beta", "")))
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
            await expectText(editFirstLine(line =>
                line.replace("beta", "NEW")))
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
            await expectText(editFirstLine(line =>
                line.replace("beta", "betabeta")))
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
            await expectText([firstLine(), ...fixtureLines()].join("\n"))
        },
    },
    {
        id: "u",
        run: async () => {
            const deleted = editFirstLine(line => line.replace("beta", "eta"))
            await place("beta", 0)
            await session.press("x")
            await session.waitForMode("input")
            await expectText(deleted)
            await session.press("u")
            await session.waitForMode("input")
            await expectText(canonical)
            await session.press("R")
            await session.waitForMode("input")
            await expectText(deleted)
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
            await expectText(editFirstLine(line => line.replace("beta ", "")))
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
            await expectText(editFirstLine(line => line.replace("beta", "")))
        },
    },
    {
        id: "nav-contract",
        run: async editor => {
            await resetNav(editor)
            await place("alpha", 0)
            await expectCaretOffset(0, "place alpha")
            await place("gamma", 0)
            await expectCaretOffset(NAV_AT("gamma"), "place gamma")
            await place("third", 2)
            await expectCaretOffset(NAV_LINE2_START + 2, "place third+2")
        },
    },
    {
        id: "nav-char",
        run: async editor => {
            await resetNav(editor)
            await moveTo("l", "alpha", ["l"], 1)
            await moveTo("3l", "alpha", ["3", "l"], 3)
            await moveTo("h", "beta", ["h"], NAV_AT("beta") - 1)
        },
    },
    {
        id: "nav-line",
        run: async editor => {
            await resetNav(editor)
            // Start at line starts so the browser's visual-column motion
            // cannot introduce off-by-one font differences.
            await moveTo("j", "alpha", ["j"], NAV_LINE1_START)
            await moveTo("k", "second", ["k"], 0)
            await moveTo("2j", "alpha", ["2", "j"], NAV_LINE2_START)
        },
    },
    {
        id: "nav-word",
        run: async editor => {
            await resetNav(editor)
            await moveTo("w beta", "alpha", ["w"], NAV_AT("beta"))
            // From beta, punctuation is its own word before gamma.
            await moveTo("w punctuation", "beta", ["w"], NAV_AT("gamma") - 1)
            await moveTo("b punctuation", "gamma", ["b"], NAV_AT("gamma") - 1)
            await moveTo("e", "alpha", ["e"], 5)
            await moveTo("ge", "beta", ["g", "e"], 5)
            await moveTo("2w", "alpha", ["2", "w"], NAV_AT("gamma") - 1)
            await moveTo("2b", "gamma", ["2", "b"], NAV_AT("beta"))
        },
    },
    {
        id: "nav-big-word",
        run: async editor => {
            await resetNav(editor)
            await moveTo("W1", "alpha", ["W"], NAV_AT("beta"))
            await moveTo("W2", "beta", ["W"], NAV_AT("delta"))
            await moveTo("B", "delta", ["B"], NAV_AT("beta"))
            // E from the middle of beta.gamma reaches the end of that WORD.
            await moveTo("E", "beta", ["E"], 16)
            await moveTo("gE", "delta", ["g", "E"], 16)
            await moveTo("2W", "alpha", ["2", "W"], NAV_AT("delta"))
            await moveTo("2B", "delta", ["2", "B"], NAV_AT("alpha"))
        },
    },
    {
        id: "nav-line-bounds",
        run: async editor => {
            await resetNav(editor)
            await moveTo("0", "beta", ["0"], 0)
            await moveTo("^", "beta", ["^"], 0)
            await moveTo("$", "alpha", ["$"], NAV_LINE0_END)
            await moveTo("gg", "second", ["g", "g"], 0)
            await moveTo("G", "alpha", ["G"], NAV.length)
        },
    },
    {
        id: "nav-find",
        run: async editor => {
            await resetNav(editor)
            await moveTo("fa", "alpha", ["f", "a"], 4)
            await moveTo("fa;", "alpha", ["f", "a", ";"], 9)
            await moveTo("ta", "alpha", ["t", "a"], 3)
            await moveTo("Fa", "delta", ["F", "a"], 15)
            await moveTo("Ta", "delta", ["T", "a"], 16)
        },
    },
    {
        id: "nav-paragraph",
        run: async editor => {
            await resetNav(editor)
            // With no blank lines the editor treats the whole document as
            // one paragraph; the next paragraph point is the last line.
            await moveTo("}", "alpha", ["}"], NAV_LINE1_START)
            await moveTo("{", "second", ["{"], 0)
        },
    },
    {
        id: "nav-bracket",
        run: async editor => {
            const text = "alpha (beta) gamma\nsecond line"
            await resetDocument(text)
            await place("(", 0)
            await session.press("%")
            await session.waitForMode("input")
            // The model's caret is an insertion point: forward lands after
            // the closing bracket, backward on the opening one.
            await expectCaretOffset(text.indexOf(")") + 1, "% forward")
            await place(")", 0)
            await session.press("%")
            await session.waitForMode("input")
            await expectCaretOffset(text.indexOf("("), "% backward")
        },
    },
    {
        id: "nav-visual-char",
        run: async editor => {
            await resetNav(editor)
            await visualTo("v l", "alpha", ["l"], { focus: 1, text: "a" })
            await visualTo("v 2l", "alpha", ["2", "l"], { focus: 2, text: "al" })
            await visualTo("v 0", "beta", ["0"], { focus: 0 })
        },
    },
    {
        id: "nav-visual-line-bounds",
        run: async editor => {
            await resetNav(editor)
            await visualTo("v $", "alpha", ["$"], { focus: NAV_LINE0_END })
        },
    },
    {
        id: "nav-visual-line-move",
        run: async editor => {
            await resetNav(editor)
            await visualTo("v j", "alpha", ["j"], {
                focus: NAV_LINE1_START,
            })
            await visualTo("v k", "second", ["k"], {
                focus: 0,
            })
        },
    },
    {
        id: "nav-visual-word",
        run: async editor => {
            await resetNav(editor)
            await visualTo("v w", "alpha", ["w"], {
                focus: NAV_AT("beta"),
                text: "alpha ",
            })
            await visualTo("v b", "beta", ["b"], {
                focus: NAV_AT("alpha"),
                text: "alpha ",
            })
            await visualTo("v e", "alpha", ["e"], { focus: 5, text: "alpha" })
            await visualTo("v 2w", "alpha", ["2", "w"], {
                focus: NAV_AT("gamma") - 1,
                text: "alpha beta",
            })
            await visualTo("v W", "alpha", ["W"], {
                focus: NAV_AT("beta"),
                text: "alpha ",
            })
            await visualTo("v B", "delta", ["B"], {
                focus: NAV_AT("beta"),
                text: "beta.gamma ",
            })
            await visualTo("v E", "beta", ["E"], {
                focus: 16,
                text: "beta.gamma",
            })
            await visualTo("v gE", "delta", ["g", "E"], { focus: 16 })
        },
    },
    {
        id: "nav-visual-line",
        run: async editor => {
            await resetNav(editor)
            await visualTo("V j", "alpha", ["j"], { moved: true }, 0, true)
            await visualTo("V k", "second", ["k"], { moved: true }, 0, true)
            await visualTo("V G", "alpha", ["G"], { moved: true }, 0, true)
        },
    },
    {
        id: "nav-visual-swap",
        run: async editor => {
            await resetNav(editor)
            await place("alpha", 0)
            await session.press("v")
            await session.waitForMode("editorvisual")
            await session.press("l")
            await session.waitForMode("editorvisual")
            const before = await range()
            await session.press("o")
            await session.waitForMode("editorvisual")
            const after = await range()
            expect(after.anchor).toBe(before.focus)
            expect(after.focus).toBe(before.anchor)
            await session.press(Key.ESCAPE)
            await session.waitForMode("input")
        },
    },
    {
        id: "nav-operator-word",
        run: async editor => {
            await resetNav(editor)
            await operateTo(editor, "dw", "alpha", ["d", "w"], NAV.replace("alpha ", ""))
            await operateTo(editor, "dW", "beta", ["d", "W"], NAV.replace("beta.gamma ", ""))
            await operateTo(editor, "db", "beta", ["d", "b"], NAV.replace("alpha ", ""))
            await operateTo(editor, "dB", "delta", ["d", "B"], NAV.replace("beta.gamma ", ""))
            await operateTo(editor, "de", "alpha", ["d", "e"], NAV.replace("alpha", ""))
            await operateTo(editor, "dE", "beta", ["d", "E"], NAV.replace("beta.gamma", ""))
        },
    },
    {
        id: "nav-operator-bounds",
        run: async editor => {
            await resetNav(editor)
            await operateTo(editor, "d0", "delta", ["d", "0"], NAV.slice(NAV_AT("delta")))
            await operateTo(editor, "d$", "beta", ["d", "$"],
                NAV.slice(0, NAV_AT("beta")) + NAV.slice(NAV_LINE0_END))
        },
    },
    {
        id: "nav-operator-document",
        run: async editor => {
            await resetNav(editor)
            await operateTo(editor, "dgg", "second", ["d", "g", "g"], NAV.slice(NAV_LINE2_START))
            await operateTo(editor, "dG", "second", ["d", "G"], NAV.slice(0, NAV_LINE0_END))
        },
    },
    {
        id: "nav-counts-word",
        run: async editor => {
            await resetNav(editor)
            await moveTo("3l", "alpha", ["3", "l"], 3)
            await moveTo("2w", "alpha", ["2", "w"], NAV_AT("gamma") - 1)
            await moveTo("2b", "gamma", ["2", "b"], NAV_AT("beta"))
            await moveTo("2e", "alpha", ["2", "e"], 10)
        },
    },
    {
        id: "nav-counts-line",
        run: async editor => {
            await resetNav(editor)
            await moveTo("2j", "alpha", ["2", "j"], NAV_LINE2_START)
        },
    },
]

const matrixIds = MATRIX.map(testCase => testCase.id)
for (const editor of active)
    for (const knownFailure of editor.knownFailures ?? [])
        if (!matrixIds.includes(knownFailure))
            console.warn(
                `Sandbox ${editor.id} lists unknown matrix case ${knownFailure}`)
for (const editor of active)
    for (const skipped of editor.skip ?? [])
        if (!matrixIds.includes(skipped))
            console.warn(
                `Sandbox ${editor.id} skips unknown matrix case ${skipped}`)

type Outcome = "ok" | "xfail" | "fail"
const outcomes: Record<string, Record<string, Outcome>> = {}

function matrixTest(editor: Sandbox, testCase: MatrixCase): void {
    const known = editor.knownFailures?.includes(testCase.id) ?? false
    sandboxTest(`${editor.id} matrix: ${testCase.id}`, async () => {
        // Boot failures are infrastructure, not command semantics: keep them
        // outside the knownFailures catch so they cannot hide as an xfail.
        await openSandbox(editor)
        canonical = editor.fixture ?? CANONICAL
        await resetDocument(canonical)
        // reset() rewrites the editor's content; a real click restores the
        // browser's key target before the case places its caret.
        await focusEditor(editor)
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
    for (const testCase of MATRIX)
        if (!editor.skip?.includes(testCase.id))
            matrixTest(editor, testCase)

/** Print the matrix as tables after the suite: it is the bug list. */
function printSummary(): void {
    const groups = [
        ["Edit matrix", matrixIds.filter(id => !id.startsWith("nav-"))],
        ["Navigation matrix", matrixIds.filter(id => id.startsWith("nav-"))],
    ]
    console.log("\nSandbox matrix (ok / xfail / fail / .. not run):")
    for (const [title, ids] of groups) {
        const table = active.map(editor => [
            editor.id,
            ...ids.map(id => outcomes[editor.id]?.[id] ?? ".."),
        ])
        const headers = ["editor", ...ids]
        const widths = headers.map((header, column) =>
            Math.max(header.length, ...table.map(row => row[column].length)))
        const line = (row: string[]): string =>
            row.map((cell, column) => cell.padEnd(widths[column])).join(" ").trimEnd()
        console.log(`\n${title}:`)
        console.log(line(headers))
        for (const row of table) console.log(line(row))
    }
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

/** The Jira fixture's bullet list: one text block per item, plus whether any
 * hard break survived inside the list. */
function jiraList(json: string): { items: string[]; hardBreak: boolean } {
    const list = JSON.parse(json).content
        .find((node: any) => node.type === "bullet_list")
    const items = (list?.content ?? []).map((item: any) =>
        (item.content ?? []).map((block: any) =>
            (block.content ?? [])
                .map((child: any) => child.text ?? "")
                .join(""),
        ).join("\n"))
    return { items, hardBreak: JSON.stringify(list).includes("hard_break") }
}

/** The inline nodes of a Jira list item's first block. */
function jiraItemNodes(json: string, index: number): any[] {
    const list = JSON.parse(json).content
        .find((node: any) => node.type === "bullet_list")
    return list?.content?.[index]?.content?.[0]?.content ?? []
}

sandboxTest("O lands the caret on the blank Jira line above", async () => {
    await openSandbox(sandbox("prosemirror"))
    await place("first item", 0)
    await session.press("O")
    await session.waitForMode("insert")
    await session.press("NEW")
    await session.waitFor("NEW above the pushed-down text", async () =>
        JSON.stringify(jiraItemNodes(await docJSON(), 0)) ===
            JSON.stringify([
                { type: "text", text: "NEW" },
                { type: "hard_break" },
                { type: "text", text: "first item" },
            ]))
})

sandboxTest("o then Enter creates the next Jira list item without an empty line", async () => {
    await openSandbox(sandbox("prosemirror"))
    await place("first item", "first item".length)
    await session.press("o")
    await session.waitForMode("insert")
    await session.press(Key.ENTER)
    await session.waitFor("the empty Jira list item to open", async () => {
        const list = jiraList(await docJSON())
        return JSON.stringify(list.items) ===
            JSON.stringify(["first item", "", "second item"]) &&
            !list.hardBreak
    })
    await session.press("NEW")
    await session.waitFor("the new list item text", async () =>
        JSON.stringify(jiraList(await docJSON()).items) ===
            JSON.stringify(["first item", "NEW", "second item"]))
    expect(jiraList(await docJSON()).hardBreak).toBe(false)
})

sandboxTest("O then Enter creates an empty Jira list item above, without a blank line", async () => {
    await openSandbox(sandbox("prosemirror"))
    await place("first item", 0)
    await session.press("O")
    await session.waitForMode("insert")
    await session.press(Key.ENTER)
    await session.waitFor("the empty Jira list item above to open", async () => {
        const list = jiraList(await docJSON())
        return JSON.stringify(list.items) ===
            JSON.stringify(["", "first item", "second item"]) &&
            !list.hardBreak
    })
    await session.press("NEW")
    await session.waitFor("the new list item above", async () =>
        JSON.stringify(jiraList(await docJSON()).items) ===
            JSON.stringify(["NEW", "first item", "second item"]))
    expect(jiraList(await docJSON()).hardBreak).toBe(false)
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

/** Reset a sandbox to an explicit document, for model-specific checks. */
async function resetTo(text: string, id = "datadog"): Promise<void> {
    expect(await session.execute<boolean>(
        `return window.reset(${JSON.stringify(text)})`)).toBe(true)
    await focusEditor(sandbox(id))
}

sandboxTest("Ace h/l/j/k and w/b move its real caret", async () => {
    await openSandbox(sandbox("ace"))
    await resetTo("alpha beta gamma\nsecond line\nthird line", "ace")
    await place("beta", 0)
    const caret = async (): Promise<[number, number]> => {
        const selection = JSON.parse(await selectionJSON())
        return [selection.start.row, selection.start.column]
    }
    expect(await caret()).toEqual([0, 6])
    for (const [key, expected] of [
        ["l", [0, 7]],
        ["h", [0, 6]],
        ["w", [0, 11]],
        ["b", [0, 6]],
        ["j", [1, 6]],
        ["k", [0, 6]],
    ] as const) {
        await session.press(key)
        await session.waitForMode("input")
        expect(await caret()).toEqual([...expected])
    }
})

sandboxTest("diw edits only the word inside a Datadog pill", async () => {
    // A pill value can contain punctuation (service:web); diw is an ordinary
    // word delete, so it leaves the rest of the value in place.
    await openSandbox(sandbox("datadog"))
    await resetTo("service:web status:error")
    await place("service", 0)
    await session.press("d")
    await session.waitForMode("editoroperator")
    await session.pressWithPause(["i", "w"])
    await session.waitForMode("input")
    await expectText(":web status:error")
    expect(JSON.parse(await docJSON())).toEqual([":web", "status:error"])
})

sandboxTest("ciw edits only the word inside a Datadog pill", async () => {
    await openSandbox(sandbox("datadog"))
    await resetTo("service:web status:error")
    await place("service", 0)
    await session.press("c")
    await session.waitForMode("editoroperator")
    await session.pressWithPause(["i", "w"])
    await session.waitForMode("insert")
    await session.press("NEW")
    await session.press(Key.ESCAPE)
    await session.waitForMode("input")
    await expectText("NEW:web status:error")
    expect(JSON.parse(await docJSON())).toEqual(["NEW:web", "status:error"])
})

sandboxTest("diW removes a whole Datadog pill", async () => {
    // A motion that covers the whole value empties the pill, and the page
    // removes it just as it does when the last character is typed away.
    await openSandbox(sandbox("datadog"))
    await resetTo("service:web")
    await place("service", 0)
    await session.press("d")
    await session.waitForMode("editoroperator")
    await session.pressWithPause(["i", "W"])
    await session.waitForMode("input")
    await expectText("")
    expect(JSON.parse(await docJSON())).toEqual([])
})

sandboxTest("ciW removes a whole Datadog pill before insert", async () => {
    await openSandbox(sandbox("datadog"))
    await resetTo("service:web")
    await place("service", 0)
    await session.press("c")
    await session.waitForMode("editoroperator")
    await session.pressWithPause(["i", "W"])
    await session.waitForMode("insert")
    await session.press("NEW")
    await session.press(Key.ESCAPE)
    await session.waitForMode("input")
    await expectText("NEW")
    expect(JSON.parse(await docJSON())).toEqual([])
})

sandboxTest("di\" deletes the quoted contents of a Datadog pill", async () => {
    await openSandbox(sandbox("datadog"))
    await resetTo('"service:web"')
    await place("service", 0)
    await session.press("d")
    await session.waitForMode("editoroperator")
    await session.pressWithPause(["i", '"'])
    await session.waitForMode("input")
    await expectText('""')
    expect(JSON.parse(await docJSON())).toEqual(['""'])
})

sandboxTest("diW deletes a word from a quoted multi-word Datadog pill", async () => {
    await openSandbox(sandbox("datadog"))
    await resetTo('"some filter" tail')
    await place("some", 0)
    await session.press("d")
    await session.waitForMode("editoroperator")
    await session.pressWithPause(["i", "W"])
    await session.waitForMode("input")
    await expectText(' filter" tail')
    expect(JSON.parse(await docJSON())).toEqual([' filter"', "tail"])
})

sandboxTest("ciW changes a word in a quoted multi-word Datadog pill", async () => {
    await openSandbox(sandbox("datadog"))
    await resetTo('"some filter" tail')
    await place("filter", 0)
    await session.press("c")
    await session.waitForMode("editoroperator")
    await session.pressWithPause(["i", "W"])
    await session.waitForMode("insert")
    await session.press("NEW")
    await session.press(Key.ESCAPE)
    await session.waitForMode("input")
    await expectText('"some NEW tail')
    expect(JSON.parse(await docJSON())).toEqual(['"some NEW', "tail"])
})

sandboxTest("l crosses a Datadog pill's trailing chrome", async () => {
    await openSandbox(sandbox("datadog"))
    await resetTo('"some filter" tail')
    await session.execute(`
        const value = document.querySelector("#dd-editor .pill-value").firstChild
        document.getSelection().setBaseAndExtent(
            value, value.length, value, value.length)
        return true
    `)
    await session.press("l")
    await session.waitForMode("input")
    expect(JSON.parse(await selectionJSON()).focus).toBe(14)
})

sandboxTest("x edits inside a Datadog pill without touching its chrome", async () => {
    await openSandbox(sandbox("datadog"))
    await resetTo("service:web status:error")
    await place("service", 1)
    await session.press("x")
    await session.waitForMode("input")
    await expectText("srvice:web status:error")
    expect(JSON.parse(await docJSON()))
        .toEqual(["srvice:web", "status:error"])
})

sandboxTest("dd clears the whole Datadog pill bar line", async () => {
    await openSandbox(sandbox("datadog"))
    await resetTo("service:web status:error")
    await place("status", 0)
    await session.press("d")
    await session.waitForMode("editoroperator")
    await session.press("d")
    await session.waitForMode("input")
    await expectText("")
    expect(JSON.parse(await docJSON())).toEqual([])
})

sandboxTest("cc empties the Datadog pill bar for replacement", async () => {
    await openSandbox(sandbox("datadog"))
    await resetTo("service:web status:error")
    await place("status", 0)
    await session.press("c")
    await session.waitForMode("editoroperator")
    await session.press("c")
    await session.waitForMode("insert")
    // cc empties the root, so send the replacement to the editor element
    // itself: emptying the focused content is what moves the key target.
    const editor = await session.driver.findElement(By.id("dd-editor"))
    await editor.sendKeys("NEW", Key.ESCAPE)
    await session.waitForMode("input")
    await expectText("NEW")
    // Typed replacement text is free text, not a new pill.
    expect(JSON.parse(await docJSON())).toEqual([])
})
