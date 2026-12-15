import { existsSync, readFileSync } from "fs"
import { join } from "path"
import { By, Key } from "selenium-webdriver"
import { EditorSession } from "./editor_session"
import { EditorPages } from "./editor_fixture"
import { bundleFile, SANDBOXES, Sandbox } from "./sandboxes/registry"
import {
    CAPABILITIES,
    TEST_ONLY_BINDINGS,
} from "./sandboxes/capabilities"
import {
    CASE_BY_ID,
    CASE_SPECS,
    GROUP_ORDER,
    MatrixCaseSpec,
} from "./sandboxes/cases"
import {
    buildCoverageReport,
    caseApplicability,
    cellLabel,
} from "./sandboxes/coverage"
import {
    CANONICAL,
    MATRIX_RUNS,
    configureMatrix,
    currentTarget,
    docJSON,
    docText,
    expectText,
    place,
    pressControl,
    resetDocument,
    selectionJSON,
    setKnownCase,
    waitForText,
    type MatrixEditor,
    type MatrixTarget,
} from "./matrix"
import { createSandboxTarget } from "./sandbox_target"

jest.setTimeout(60000)

// One generic command matrix runs against every sandbox in the registry;
// editor-specific model assertions stay as separate cases keyed by id.
// The cases, helpers and target contract live in ./matrix.ts so the live
// website probe can reuse the same command bodies.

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

beforeAll(async () => {
    if (!ready) return
    await pages!.listen()
    session = await EditorSession.start()
    // Production maps drive the matrix. Only the search prompt is replaced
    // with fixed queries, and that override is declared and explained in
    // capabilities.ts. Config lives in extension storage, so setting it once
    // is enough for every page the suite opens.
    await session.config(TEST_ONLY_BINDINGS, { inputmodeblockunmapped: "true" })
})
afterAll(async () => {
    if (!ready) return
    // Shard processes only see one slice of the matrix; the full table is
    // printed by the serial run and by the coverage gate.
    if (!process.env.MATRIX_SHARD) printSummary()
    await session.stop()
    await pages!.close()
})

/** Load a sandbox page when it is not already loaded and point the shared
 * matrix target at it. A reused page can be left in insert, visual or
 * operator-pending mode, but Escape in input mode blurs the field, so only
 * leave the other modes explicitly. */
let loadedSandboxId: string | undefined
let loadedTarget: MatrixTarget | undefined

async function loadSandbox(sandbox: Sandbox, reuse = false): Promise<void> {
    if (!pages) throw new Error("Editor sandboxes are not built")
    if (reuse && loadedSandboxId === sandbox.id && loadedTarget) {
        configureMatrix(loadedTarget, sandbox.fixture)
        return
    }
    const url = pages.url(sandbox.page)
    await session.driver.get(
        sandbox.host ? url.replace("127.0.0.1", sandbox.host) : url)
    await session.waitFor(`${sandbox.id} to boot`, () =>
        session.execute<boolean>("return Boolean(window.ready)"), 15000)
    expect(await session.execute<string>("return window.kind"))
        .toBe(sandbox.kind)
    loadedSandboxId = sandbox.id
    loadedTarget = createSandboxTarget(session, sandbox)
    configureMatrix(loadedTarget, sandbox.fixture)
}

/** Open a fresh page and leave it in input mode. Custom page tests use this:
 * a fresh document also clears listeners they install on the page. */
async function openSandbox(sandbox: Sandbox): Promise<void> {
    await loadSandbox(sandbox)
    await currentTarget().enterInput()
}

function sandbox(id: string): Sandbox {
    const found = active.find(candidate => candidate.id === id)
    if (!found) throw new Error(`Sandbox ${id} is not active`)
    return found
}

interface MatrixCase extends MatrixCaseSpec {
    run: (editor: MatrixEditor) => Promise<void>
}

const missingRuns = CASE_SPECS.filter(
    spec => !MATRIX_RUNS.some(run => run.id === spec.id))
if (missingRuns.length)
    throw new Error(
        `Matrix cases have no run body: ${missingRuns
            .map(spec => spec.id).join(", ")}`)
const MATRIX: MatrixCase[] = MATRIX_RUNS.map(run => {
    const spec = CASE_BY_ID.get(run.id)
    if (!spec) throw new Error(`Matrix run ${run.id} has no case metadata`)
    return { ...spec, run: run.run }
})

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
        // The matrix groups cases by sandbox, so only the first case pays for
        // navigation and the framework boot.
        await loadSandbox(editor, true)
        await resetDocument(editor.fixture ?? CANONICAL)
        // reset() rewrites the editor's content; a real click restores the
        // browser's key target before the case places its caret.
        await currentTarget().enterInput()
        const row = (outcomes[editor.id] ??= {})
        setKnownCase(known)
        try {
            let passed = false
            try {
                await testCase.run({ id: editor.id, editor: editor.editor })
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
            setKnownCase(false)
        }
    })
}

for (const editor of active)
    for (const testCase of MATRIX)
        if ((HEAVY || !testCase.heavy) &&
            caseApplicability(editor, testCase).applies)
            matrixTest(editor, testCase)

/** Print the matrix as tables after the suite: it is the bug list. */
function printSummary(): void {
    const groups = GROUP_ORDER.map(group => [
        `${group[0].toUpperCase()}${group.slice(1)} matrix`,
        MATRIX.filter(testCase => testCase.group === group)
            .map(testCase => testCase.id),
    ]).filter(([, ids]) => ids.length > 0) as Array<[string, string[]]>
    console.log("\nSandbox matrix (ok / xfail / fail / .. not run):")
    for (const [title, ids] of groups) {
        const table = active.map(editor => [
            editor.id,
            ...ids.map(id => {
                if (!caseApplicability(editor, CASE_BY_ID.get(id)!).applies)
                    return ".."
                return outcomes[editor.id]?.[id] ?? ".."
            }),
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
    printCapabilityTable()
}

/** Print the capability matrix: the coverage gate's visible result. */
function printCapabilityTable(): void {
    const report = buildCoverageReport(active, CASE_SPECS, CAPABILITIES)
    const ids = CAPABILITIES.map(capability => capability.id)
    const table = active.map(editor => [
        editor.id,
        ...ids.map(id => cellLabel(report.cells[id]?.[editor.id])),
    ])
    const headers = ["capability", ...active.map(editor => editor.id)]
    const rows = ids.map((id, index) => [
        id,
        ...active.map((_, column) => table[column][index + 1]),
    ])
    const widths = headers.map((header, column) =>
        Math.max(header.length, ...rows.map(row => row[column].length)))
    const line = (row: string[]): string =>
        row.map((cell, column) => cell.padEnd(widths[column])).join(" ").trimEnd()
    console.log("\nCapability coverage (ok / bug / .. n/a / site / unsup / GAP):")
    console.log(line(headers))
    for (const row of rows) console.log(line(row))
    if (report.bugs.length)
        console.log(`\nTracked gaps: ${report.bugs.length}`)
    if (report.gaps.length)
        console.log(`\nUnexplained gaps: ${report.gaps.length}`)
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

    await pressControl("r")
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
async function resetTo(text: string, _id = "datadog"): Promise<void> {
    expect(await currentTarget().resetDocument(text)).toBe(true)
    await currentTarget().focusEditor()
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
