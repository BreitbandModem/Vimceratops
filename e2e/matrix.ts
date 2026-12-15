/** The shared Vim command matrix and its target contract.
 *
 * The case bodies are editor-agnostic: every read, write, key press and wait
 * goes through a MatrixTarget. The local e2e Jest suite supplies a sandbox
 * target backed by the page helpers; the live probe supplies a site target
 * backed by an injected DOM probe on a real website. Keeping the cases here
 * means both runners exercise the exact same commands and assertions.
 */
import { Key } from "selenium-webdriver"

export interface MatrixRange {
    anchor: number
    focus: number
    text: string
}

export interface MatrixEditor {
    id: string
    editor?: string
}

export interface MatrixTarget {
    readonly id: string
    readonly editor?: string
    /** Extra delay after placing the caret, for async site models. */
    readonly settleMs?: number
    /** How long a motion may take to surface in the caret oracle. */
    readonly caretWaitMs?: number
    press(...keys: string[]): Promise<void>
    pressWithPause(keys: string[], pauseMs?: number): Promise<void>
    pressControl(key: string): Promise<void>
    waitFor(
        description: string,
        predicate: () => Promise<boolean>,
        timeout?: number,
        pollMs?: number,
    ): Promise<void>
    waitForMode(mode: string, timeout?: number, pollMs?: number): Promise<void>
    focusEditor(): Promise<void>
    enterInput(): Promise<void>
    resetDocument(text: string): Promise<boolean>
    docText(): Promise<string>
    docJSON(): Promise<string>
    selectionJSON(): Promise<string>
    caret(): Promise<number>
    range(): Promise<MatrixRange>
    placeAt(needle: string, offset?: number): Promise<boolean>
    settlePlacement(): Promise<void>
    mouseSelect(needle: string): Promise<boolean>
    typeIntoEditor(typed: string): Promise<void>
}

/** The shared fixture. reset() turns this into paragraphs/lines in every
 * sandbox so one expected string works everywhere. A sandbox that only has
 * one logical line (a query bar) sets its own fixture. */
export const CANONICAL = "alpha beta gamma\nsecond line\nthird line"

let activeTarget: MatrixTarget | null = null
/** The fixture for the case currently running. */
let canonical = CANONICAL
let knownCase = false

export function configureMatrix(
    target: MatrixTarget,
    fixture: string = CANONICAL,
): void {
    activeTarget = target
    canonical = fixture || CANONICAL
}

export function currentTarget(): MatrixTarget {
    if (!activeTarget) throw new Error("matrix target is not configured")
    return activeTarget
}

export function setKnownCase(value: boolean): void {
    knownCase = value
}

/** Minimal assertion surface for the shared cases; throws plain Errors so a
 * Jest test and the live runner record the same failure messages. */
function show(value: unknown): string {
    try {
        return JSON.stringify(value)
    } catch (_) {
        return String(value)
    }
}

function expect(actual: any) {
    return {
        toBe(expected: any): void {
            if (!Object.is(actual, expected))
                throw new Error(`Expected ${show(actual)} to be ${show(expected)}`)
        },
        toEqual(expected: any): void {
            if (show(actual) !== show(expected))
                throw new Error(`Expected ${show(actual)} to equal ${show(expected)}`)
        },
        toBeGreaterThan(expected: number): void {
            if (!(actual > expected))
                throw new Error(
                    `Expected ${show(actual)} to be greater than ${show(expected)}`,
                )
        },
    }
}

/** The session-shaped facade the moved case bodies use. */
const session = {
    press: (...keys: string[]) => currentTarget().press(...keys),
    pressWithPause: (keys: string[], pauseMs?: number) =>
        currentTarget().pressWithPause(keys, pauseMs),
    waitFor: (
        description: string,
        predicate: () => Promise<boolean>,
        timeout?: number,
        pollMs?: number,
    ) => currentTarget().waitFor(description, predicate, timeout, pollMs),
    waitForMode: (mode: string, timeout?: number, pollMs?: number) =>
        currentTarget().waitForMode(mode, timeout, pollMs),
}

const fixtureLines = (): string[] => canonical.split("\n")
const firstLine = (): string => fixtureLines()[0]
const editFirstLine = (edit: (line: string) => string): string =>
    [edit(firstLine()), ...fixtureLines().slice(1)].join("\n")
const dropLines = (count: number): string =>
    fixtureLines().slice(count).join("\n")

const normalize = (text: string): string => text.replace(/\n$/, "")

export const docText = async (): Promise<string> =>
    normalize(await currentTarget().docText())
export const docJSON = (): Promise<string> => currentTarget().docJSON()
export const docData = async (): Promise<any> => JSON.parse(await docJSON())
export const selectionJSON = (): Promise<string> =>
    currentTarget().selectionJSON()
export const caret = (): Promise<number> => currentTarget().caret()
export const range = (): Promise<MatrixRange> => currentTarget().range()

export const waitForText = async (
    text: string,
    timeout = 5000,
): Promise<void> => {
    await currentTarget().waitFor(
        `model text ${JSON.stringify(text)}`,
        async () => (await docText()).includes(text),
        timeout,
    )
}

/** Known failures are expected to miss the model update; a short wait keeps
 * the matrix from spending five seconds per recorded gap. */
export const expectText = async (
    text: string,
    timeout = knownCase ? 1500 : 5000,
): Promise<void> => {
    let actual = ""
    await currentTarget().waitFor(
        `model text to equal ${JSON.stringify(text)}`,
        async () => (actual = await docText()) === text,
        timeout,
    )
    expect(actual).toBe(text)
}

export async function resetDocument(text: string): Promise<void> {
    const reset = await currentTarget().resetDocument(text)
    expect(reset).toBe(true)
}

export async function place(needle: string, offset = 0): Promise<void> {
    const placed = await currentTarget().placeAt(needle, offset)
    expect(placed).toBe(true)
    await currentTarget().settlePlacement()
}

export async function pressControl(key: string): Promise<void> {
    await currentTarget().pressControl(key)
}

export async function mouseSelect(needle: string, id?: string): Promise<void> {
    const selected = await currentTarget().mouseSelect(needle)
    expect(selected).toBe(true)
    void id
}

const NAV = "alpha beta.gamma delta epsilon\nsecond line\nthird line"
const NAV_AT = (needle: string, from = 0): number => NAV.indexOf(needle, from)
const NAV_LINE0_END = NAV.indexOf("\n")
const NAV_LINE1_START = NAV_AT("second")
const NAV_LINE2_START = NAV_AT("third")

async function resetNav(_editor: MatrixEditor): Promise<void> {
    // The matrix harness has already focused the editor. Reset only the
    // document: a second click here would land as a double-click and select
    // a word, entering visual mode before the case even starts.
    await resetDocument(NAV)
}

async function expectCaretOffset(expected: number, label: string): Promise<void> {
    // Model-owned editors sync their selection from the DOM on the next
    // turn; give a correct move a moment to surface before failing.
    await session.waitFor(`${label} caret`, async () =>
        (await caret()) === expected,
        currentTarget().caretWaitMs ?? 300).catch(() => undefined)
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
    editor: MatrixEditor,
    label: string,
    start: string,
    keys: string[],
    expected: string,
    offset = 0,
): Promise<void> {
    await resetNav(editor)
    await place(start, offset)
    let index = 0
    while (index < keys.length && /^[1-9][0-9]*$/.test(keys[index]))
        await session.press(keys[index++])
    await session.press(keys[index])
    await session.waitForMode("editoroperator")
    await session.pressWithPause(keys.slice(index + 1))
    await session.waitForMode("input")
    // Linewise deletes can leave an empty leading/trailing block in rich
    // editors; navigation assertions compare the remaining lines.
    const actual = (await docText()).replace(/^\n+|\n+$/g, "")
    if (actual !== expected)
        throw new Error(
            `${label}: text ${JSON.stringify(actual)}, expected ${JSON.stringify(expected)}`)
}

/** Run one operator sequence against an explicit document and assert text. */
async function operatorText(
    label: string,
    text: string,
    start: string,
    keys: string[],
    expected: string,
    offset = 0,
): Promise<void> {
    await resetDocument(text)
    await place(start, offset)
    let index = 0
    while (index < keys.length && /^[1-9][0-9]*$/.test(keys[index]))
        await session.press(keys[index++])
    await session.press(keys[index])
    try {
        await session.waitForMode("editoroperator")
    } catch (error) {
        throw new Error(`${label}: operator never armed (${(error as Error).message})`)
    }
    await session.pressWithPause(keys.slice(index + 1))
    try {
        await session.waitForMode("input")
    } catch (error) {
        throw new Error(`${label}: operator never finished (${(error as Error).message})`)
    }
    const actual = (await docText()).replace(/^\n+|\n+$/g, "")
    if (actual !== expected)
        throw new Error(
            `${label}: text ${JSON.stringify(actual)}, expected ${JSON.stringify(expected)}`)
}

/** Type text into the editor root through insert mode. Sending to the root
 * element rather than the active element matters for a page that empties its
 * focused content (a query bar after cc): focus can move to the body. */
async function typeIntoEditor(
    _editor: MatrixEditor,
    typed: string,
): Promise<void> {
    await currentTarget().typeIntoEditor(typed)
}

/** Type text through insert mode at a position and assert the document. */
async function insertAt(
    label: string,
    text: string,
    start: string,
    key: string,
    typed: string,
    expected: string,
    offset = 0,
): Promise<void> {
    await resetDocument(text)
    await place(start, offset)
    await session.press(key)
    await session.waitForMode("insert")
    // Typing goes to the active editing surface.
    await session.press(typed)
    await session.press(Key.ESCAPE)
    await session.waitForMode("input")
    const actual = (await docText()).replace(/^\n+|\n+$/g, "")
    if (actual !== expected)
        throw new Error(
            `${label}: text ${JSON.stringify(actual)}, expected ${JSON.stringify(expected)}`)
}

/** The run bodies, keyed by the metadata in `sandboxes/cases.ts`. */

export interface MatrixRun {
    id: string
    run: (editor: MatrixEditor) => Promise<void>
}

export const MATRIX_RUNS: MatrixRun[] = [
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
            // Redo is the production <C-r> chord, not the test-only R map.
            await pressControl("r")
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
            // With no blank lines the whole document is one paragraph, so
            // a block editor lands on the next line and a plain text model
            // on the document end. Both are a real forward move.
            await place("alpha", 0)
            await session.press("}")
            await session.waitForMode("input")
            const after = await caret()
            if (after <= 0)
                throw new Error(`}: caret stayed at ${after}`)
            await place("second", 0)
            await session.press("{")
            await session.waitForMode("input")
            if ((await caret()) >= NAV_LINE1_START)
                throw new Error(`{: caret stayed at ${await caret()}`)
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
    {
        id: "nav-single-line",
        run: async () => {
            const text = "alpha beta.gamma delta epsilon"
            const at = (needle: string, from = 0): number =>
                text.indexOf(needle, from)
            await resetDocument(text)
            await moveTo("l", "alpha", ["l"], 1)
            await moveTo("3l", "alpha", ["3", "l"], 3)
            await moveTo("w", "alpha", ["w"], at("beta"))
            await moveTo("b", "gamma", ["b"], at("gamma") - 1)
            await moveTo("e", "alpha", ["e"], 5)
            await moveTo("W", "alpha", ["W"], at("beta"))
            await moveTo("B", "delta", ["B"], at("beta"))
            await moveTo("E", "beta", ["E"], 16)
            await moveTo("0", "beta", ["0"], 0)
            await moveTo("$", "alpha", ["$"], text.length)
            await moveTo("fa", "alpha", ["f", "a"], 4)
            await moveTo("Fa", "delta", ["F", "a"], 15)
        },
    },
    {
        id: "nav-column",
        run: async editor => {
            await resetNav(editor)
            // Start at a known column on line 0 and preserve it through j/k.
            await moveTo("j column", "beta", ["j"], NAV_LINE1_START + 8, 2)
            await moveTo("k column", "second", ["k"], 8, 8)
        },
    },
    {
        id: "nav-word-boundary",
        run: async editor => {
            await resetNav(editor)
            await moveTo("w line boundary", "epsilon", ["w"],
                NAV_LINE1_START)
            await moveTo("b line boundary", "second", ["b"],
                NAV_AT("epsilon"))
        },
    },
    {
        id: "nav-paragraph-blank",
        run: async editor => {
            const text = "alpha beta\n\nsecond line\nthird line"
            const second = text.indexOf("second")
            await resetNav(editor)
            await resetDocument(text)
            await place("alpha", 0)
            await session.press("}")
            await session.waitForMode("input")
            const after = await caret()
            // A block model may land on the blank line's boundary rather
            // than the first character of the next paragraph; both are the
            // next paragraph point, not the starting line.
            if (after < second - 1 || after > second)
                throw new Error(`}: caret ${after}, expected near ${second}`)
            await place("second", 0)
            await session.press("{")
            await session.waitForMode("input")
            if ((await caret()) >= second)
                throw new Error(`{: caret ${await caret()} stayed in the paragraph`)
        },
    },
    {
        id: "nav-bracket-nested",
        run: async () => {
            const text = "a (b [c] d) e"
            await resetDocument(text)
            await place("(", 0)
            await session.press("%")
            await session.waitForMode("input")
            await expectCaretOffset(text.indexOf(")") + 1, "% outer forward")
            await place(")", 0)
            await session.press("%")
            await session.waitForMode("input")
            await expectCaretOffset(text.indexOf("("), "% outer backward")
            await place("[", 0)
            await session.press("%")
            await session.waitForMode("input")
            await expectCaretOffset(text.indexOf("]") + 1, "% nested forward")
        },
    },
    {
        id: "operator-single-line",
        run: async () => {
            const text = "alpha beta gamma"
            await operatorText("dw", text, "alpha", ["d", "w"], "beta gamma")
            await operatorText("d2w", text, "alpha", ["d", "2", "w"],
                "gamma")
            await operatorText("2dw", text, "alpha", ["2", "d", "w"],
                "gamma")
            await operatorText("d$", text, "beta", ["d", "$"], "alpha ")
            await operatorText("d0", text, "gamma", ["d", "0"], "gamma")
        },
    },
    {
        id: "operator-word-count",
        run: async editor => {
            await resetNav(editor)
            await operateTo(editor, "d2w", "alpha", ["d", "2", "w"],
                NAV.replace("alpha beta", ""))
            await operateTo(editor, "2dw", "alpha", ["2", "d", "w"],
                NAV.replace("alpha beta", ""))
        },
    },
    {
        id: "operator-paragraph",
        run: async () => {
            const text = "alpha beta\n\nsecond line\nthird line"
            await resetDocument(text)
            await place("alpha", 0)
            await session.press("d")
            await session.waitForMode("editoroperator")
            await session.press("}")
            await session.waitForMode("input")
            const actual = (await docText()).replace(/^\n+|\n+$/g, "")
            expect(actual).toBe("second line\nthird line")
        },
    },
    {
        id: "operator-bracket",
        run: async () => {
            const text = "a(b)c"
            await resetDocument(text)
            await place("(", 0)
            await session.press("d")
            await session.waitForMode("editoroperator")
            await session.press("%")
            await session.waitForMode("input")
            await expectText("ac")
        },
    },
    {
        id: "operator-text-objects",
        run: async () => {
            await operatorText("di\"", 'say "some words" end', "some",
                ["d", "i", '"'], 'say "" end')
            await operatorText("di'", "say 'some words' end", "some",
                ["d", "i", "'"], "say '' end")
            await operatorText("di`", "say `some words` end", "some",
                ["d", "i", "`"], "say `` end")
            await operatorText("di(", "f(x, y)", "x", ["d", "i", "("],
                "f()")
            await operatorText("diW", "foo.bar baz", "bar",
                ["d", "i", "W"], " baz")
        },
    },
    {
        id: "operator-text-objects-paragraph",
        run: async () => {
            const text = "alpha beta\n\nsecond line\nthird line"
            await resetDocument(text)
            await place("alpha", 0)
            await session.press("d")
            await session.waitForMode("editoroperator")
            await session.pressWithPause(["i", "p"])
            await session.waitForMode("input")
            const actual = (await docText()).replace(/^\n+|\n+$/g, "")
            expect(actual).toBe("second line\nthird line")
        },
    },
    {
        id: "operator-find",
        run: async editor => {
            const text = "alpha beta gamma"
            await operatorText("dfa", text, "alpha", ["d", "f", "a"],
                " beta gamma")
            await operatorText("dta", text, "alpha", ["d", "t", "a"],
                "a beta gamma")
            await operatorText("dFa", text, "beta", ["d", "F", "a"],
                "alph gamma", 3)
            await operatorText("dTa", text, "beta", ["d", "T", "a"],
                "alpha gamma", 3)
            await operatorText("yfa", text, "alpha", ["y", "f", "a"],
                text)
            await session.press("P")
            await session.waitForMode("input")
            await expectText("alphaalpha beta gamma")
            // cfa needs the capture; redo it explicitly.
            await resetDocument(text)
            await place("alpha", 0)
            await session.press("c")
            await session.waitForMode("editoroperator")
            await session.press("f")
            await session.waitForMode("editorchar")
            await session.press("a")
            await session.waitForMode("insert")
            // A query bar can move its key target after the change; send the
            // replacement to the editor root there.
            if (editor.id === "datadog") {
                await typeIntoEditor(editor, "X")
            } else {
                await session.press("X")
                await session.press(Key.ESCAPE)
            }
            await session.waitForMode("input")
            await expectText("X beta gamma")
        },
    },
    {
        id: "search-word",
        run: async () => {
            const text = "alpha beta gamma\nsecond beta line\nthird beta"
            await resetDocument(text)
            await place("beta", 0)
            await session.press("*")
            await session.waitForMode("input")
            await session.waitFor("the next beta to be selected", async () =>
                (await range()).text === "beta")
            const first = await range()
            expect(first.anchor)
                .toBe(text.indexOf("beta", text.indexOf("beta") + 1))
            await session.press("n")
            await session.waitForMode("input")
            await session.waitFor("the third beta to be selected", async () =>
                (await range()).text === "beta" &&
                (await range()).anchor > first.anchor)
            await session.press("N")
            await session.waitForMode("input")
            await session.waitFor("N to return to the second beta", async () =>
                (await range()).anchor === first.anchor)
        },
    },
    {
        id: "search-prompt",
        run: async () => {
            const text = "alpha beta gamma\nsecond beta line\nthird beta"
            await resetDocument(text)
            await place("alpha", 0)
            await session.press("/")
            await session.waitForMode("input")
            await session.waitFor("forward / to select beta", async () =>
                (await range()).text === "beta")
            expect((await range()).anchor).toBe(text.indexOf("beta"))
            await resetDocument(text)
            await place("third beta", 10)
            await session.press("?")
            await session.waitForMode("input")
            await session.waitFor("backward ? to select the last beta", async () =>
                (await range()).text === "beta")
            expect((await range()).anchor).toBe(text.lastIndexOf("beta"))
        },
    },
    {
        id: "search-match",
        run: async editor => {
            const text = "alpha beta gamma\nsecond beta line\nthird beta"
            await resetDocument(text)
            await place("alpha", 0)
            await session.press("/")
            await session.waitForMode("input")
            await session.waitFor("forward / to select beta", async () =>
                (await range()).text === "beta")
            await session.press("c")
            await session.waitForMode("editoroperator")
            await session.pressWithPause(["g", "n"])
            await session.waitForMode("insert")
            if (editor.id === "datadog") {
                await typeIntoEditor(editor, "X")
            } else {
                await session.press("X")
                await session.press(Key.ESCAPE)
            }
            await session.waitForMode("input")
            await expectText("alpha X gamma\nsecond beta line\nthird beta")
        },
    },
    {
        id: "edit-indent",
        run: async () => {
            const depths = async (): Promise<number[]> =>
                (await docData()).map((block: any) => block.depth)
            await resetDocument(canonical)
            expect(await depths()).toEqual([0, 0, 0])
            await place("second", 0)
            await session.pressWithPause([">", ">"])
            await session.waitForMode("input")
            expect(await depths()).toEqual([0, 1, 0])
            await session.pressWithPause(["<", "<"])
            await session.waitForMode("input")
            expect(await depths()).toEqual([0, 0, 0])
        },
    },
    {
        id: "visual-indent",
        run: async () => {
            const depths = async (): Promise<number[]> =>
                (await docData()).map((block: any) => block.depth)
            await resetDocument(canonical)
            await place("second", 0)
            await session.press("V")
            await session.waitForMode("editorvisualline")
            await session.press(">")
            await session.waitForMode("input")
            expect(await depths()).toEqual([0, 1, 0])
            await place("second", 0)
            await session.press("V")
            await session.waitForMode("editorvisualline")
            await session.press("<")
            await session.waitForMode("input")
            expect(await depths()).toEqual([0, 0, 0])
        },
    },
    {
        id: "site-keyonly",
        run: async () => {
            const lines = fixtureLines()
            await resetDocument(canonical)
            await place("beta", 0)
            await session.press("x")
            await session.waitForMode("input")
            await expectText(editFirstLine(line => line.replace("beta", "eta")))

            await resetDocument(canonical)
            await place("beta", 0)
            await session.press("D")
            await session.waitForMode("input")
            await expectText(editFirstLine(line =>
                line.slice(0, line.indexOf("beta"))))

            await resetDocument(canonical)
            await place("beta", 0)
            await session.press("r")
            await session.waitForMode("editorchar")
            await session.press("z")
            await session.waitForMode("input")
            await expectText(editFirstLine(line => line.replace("beta", "zeta")))

            await resetDocument(canonical)
            await place(lines[1], 0)
            await session.press("V")
            await session.waitForMode("editorvisualline")
            await session.press("d")
            await session.waitForMode("input")
            await expectText([lines[0], ...lines.slice(2)].join("\n"))
        },
    },
    {
        id: "edit-change-line",
        run: async editor => {
            const lines = fixtureLines()
            await place(lines[0], 0)
            await session.press("c")
            await session.waitForMode("editoroperator")
            await session.press("c")
            await session.waitForMode("insert")
            if (editor.id === "datadog") {
                await typeIntoEditor(editor, "NEW")
            } else {
                await session.press("NEW")
                await session.press(Key.ESCAPE)
            }
            await session.waitForMode("input")
            await expectText(["NEW", ...lines.slice(1)].join("\n"))
        },
    },
    {
        id: "edit-yank-line-end",
        run: async () => {
            const line = firstLine()
            const start = line.indexOf("beta")
            await place("beta", 0)
            await session.press("Y")
            await session.waitForMode("input")
            await session.press("P")
            await session.waitForMode("input")
            await expectText(editFirstLine(value =>
                value.slice(0, start) + value.slice(start) + value.slice(start)))
        },
    },
    {
        id: "insert-basic",
        run: async () => {
            const line = firstLine()
            await insertAt("i", canonical, "beta", "i", "X",
                editFirstLine(value => value.replace("beta", "Xbeta")))
            await insertAt("a", canonical, "beta", "a", "X",
                editFirstLine(value => value.replace("beta", "Xbeta")))
            await insertAt("I", canonical, "beta", "I", "X ",
                editFirstLine(value => `X ${value}`))
            await insertAt("A", canonical, "beta", "A", "X",
                editFirstLine(value => `${value}X`))
            await insertAt("C", canonical, "beta", "C", "NEW",
                editFirstLine(value => value.slice(0, value.indexOf("beta")) + "NEW"))
            expect(line.length).toBeGreaterThan(0)
        },
    },
    {
        id: "insert-open-lines",
        run: async () => {
            const lines = fixtureLines()
            await insertAt("o", canonical, lines[0], "o", "NEW",
                [lines[0], "NEW", ...lines.slice(1)].join("\n"))
            await insertAt("O", canonical, lines[1], "O", "NEW",
                [lines[0], "NEW", ...lines.slice(1)].join("\n"))
        },
    },
    {
        id: "visual-change-yank-put",
        run: async editor => {
            await resetDocument("one two three")
            await place("one", 0)
            await session.press("v")
            await session.waitForMode("editorvisual")
            await session.press("w")
            await session.press("c")
            await session.waitForMode("insert")
            // A query bar that empties its focused root can move the key
            // target to the body; send the replacement to the root there.
            if (editor.id === "datadog") {
                await typeIntoEditor(editor, "NEW")
            } else {
                await session.press("NEW")
                await session.press(Key.ESCAPE)
            }
            await session.waitForMode("input")
            await expectText("NEWtwo three")

            await resetDocument("one two")
            await place("one", 0)
            await session.press("v")
            await session.waitForMode("editorvisual")
            await session.press("e")
            await session.press("y")
            await session.waitForMode("input")
            await place("two", 0)
            await session.press("v")
            await session.waitForMode("editorvisual")
            await session.pressWithPause(["i", "w"])
            await session.press("p")
            await session.waitForMode("input")
            await expectText("one one")
        },
    },
    {
        id: "visual-line-ops",
        run: async () => {
            const lines = fixtureLines()
            await resetDocument(canonical)
            await place(lines[0], 0)
            await session.press("V")
            await session.waitForMode("editorvisualline")
            await session.press("d")
            await session.waitForMode("input")
            await expectText(lines.slice(1).join("\n"))

            await resetDocument(canonical)
            await place(lines[0], 0)
            await session.press("V")
            await session.waitForMode("editorvisualline")
            await session.press("y")
            await session.waitForMode("input")
            await session.press("p")
            await session.waitForMode("input")
            await expectText([lines[0], ...lines].join("\n"))

            await resetDocument(canonical)
            await place(lines[1], 0)
            await session.press("V")
            await session.waitForMode("editorvisualline")
            await session.press("c")
            await session.waitForMode("insert")
            await session.press(Key.ESCAPE)
            await session.waitForMode("input")
            // Vim's Vc removes the selected line; a rich editor may leave
            // an empty block where the line was. Both mean the line is gone.
            const changed = (await docText())
                .replace(/\n+/g, "\n")
                .replace(/^\n+|\n+$/g, "")
            expect(changed).toBe([lines[0], ...lines.slice(2)].join("\n"))
        },
    },
    {
        id: "visual-text-objects",
        run: async () => {
            await resetDocument("one two")
            await place("two", 0)
            await session.press("v")
            await session.waitForMode("editorvisual")
            await session.pressWithPause(["i", "w"])
            await session.press("d")
            await session.waitForMode("input")
            await expectText("one ")

            await resetDocument('say "some words" end')
            await place("some", 0)
            await session.press("v")
            await session.waitForMode("editorvisual")
            await session.pressWithPause(["i", '"'])
            await session.press("d")
            await session.waitForMode("input")
            await expectText('say "" end')

            await resetDocument("f(x, y)")
            await place("x", 0)
            await session.press("v")
            await session.waitForMode("editorvisual")
            await session.pressWithPause(["i", "("])
            await session.press("d")
            await session.waitForMode("input")
            await expectText("f()")
        },
    },
    {
        id: "visual-text-objects-paragraph",
        run: async () => {
            const text = "alpha beta\n\nsecond line\nthird line"
            await resetDocument(text)
            await place("alpha", 0)
            await session.press("v")
            await session.waitForMode("editorvisual")
            await session.pressWithPause(["i", "p"])
            await session.press("d")
            await session.waitForMode("input")
            const actual = (await docText()).replace(/^\n+|\n+$/g, "")
            expect(actual).toBe("second line\nthird line")
        },
    },
    {
        id: "motion-page",
        run: async () => {
            const text = Array.from({ length: 24 },
                (_, index) => `line ${index}`).join("\n")
            await resetDocument(text)
            await place("line 0", 0)
            const start = await caret()
            await pressControl("d")
            await session.waitForMode("input")
            await session.waitFor("half-page down to move", async () =>
                (await caret()) > start)
            const down = await caret()
            await pressControl("u")
            await session.waitForMode("input")
            await session.waitFor("half-page up to move", async () =>
                (await caret()) !== down)
        },
    },
    {
        id: "edge-empty",
        run: async () => {
            await resetDocument("")
            await session.press("i")
            await session.waitForMode("insert")
            await session.press("NEW")
            await session.press(Key.ESCAPE)
            await session.waitForMode("input")
            const actual = (await docText()).replace(/^\n+|\n+$/g, "")
            expect(actual).toBe("NEW")
        },
    },
    {
        id: "edge-trailing-blank",
        run: async () => {
            await resetDocument("alpha\nsecond\n")
            await place("second", 0)
            await session.press("d")
            await session.waitForMode("editoroperator")
            await session.press("d")
            await session.waitForMode("input")
            const actual = await docText()
            expect(actual.startsWith("\n")).toBe(false)
            expect(actual.replace(/\n+$/g, "")).toBe("alpha")
        },
    },
    {
        id: "edge-whitespace",
        run: async () => {
            const text = "\t alpha  \nsecond"
            await resetDocument(text)
            const current = await docText()
            const newline = current.indexOf("\n")
            const lineEnd = newline < 0 ? current.length : newline
            await moveTo("0 whitespace", "alpha", ["0"], 0)
            await moveTo("^ whitespace", "alpha", ["^"], 2)
            await moveTo("$ whitespace", "alpha", ["$"], lineEnd)
        },
    },
    {
        id: "edge-unicode",
        run: async () => {
            const text = "a😀b c"
            await resetDocument(text)
            await place("b", 0)
            await session.press("x")
            await session.waitForMode("input")
            await expectText("a😀 c")
        },
    },
    {
        id: "edge-linewise-blocks",
        run: async () => {
            const text = "alpha\nbeta\ngamma"
            await resetDocument(text)
            await place("beta", 0)
            await session.press("d")
            await session.waitForMode("editoroperator")
            await session.press("d")
            await session.waitForMode("input")
            await expectText("alpha\ngamma")
        },
    },
    {
        id: "heavy-long-document",
        run: async () => {
            const text = Array.from({ length: 160 },
                (_, index) => `line ${index} of a long document`).join("\n")
            await resetDocument(text)
            await place("line 0", 0)
            await session.press("G")
            await session.waitForMode("input")
            await expectCaretOffset(text.length, "G long document")
            await session.press("g")
            await session.press("g")
            await session.waitForMode("input")
            await expectCaretOffset(0, "gg long document")
        },
    },
]

/** Join the run bodies to their coverage metadata. A spec without a run or a
 * run without a spec is a source-of-truth bug, not a skipped test. */
