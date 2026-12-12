/**
 * Driver-agnostic conformance suites for the EditingSurface contract.
 *
 * `runSurfaceConformance` is the read half: snapshot laziness, immutability
 * and eagerness, selection direction, `setCaretInBlock`, lines, capabilities
 * and UTF-16 offset accounting. It is reused verbatim by FakeSurface, the
 * flat and Ace drivers and DomSurface. A fixture may provide its own `seed`
 * because the DOM substrate's multi-block form must be built as blocks, not
 * spliced through one insert; drivers without one seed through the contract.
 *
 * `runWriteConformance` is the write half: apply semantics, the select-bounds
 * rejections, history and transactions. Drivers with an honest write channel
 * run it (fake, flat, DomSurface). A driver that delegates undo to the page
 * (`history: "none"`) passes `{ history: false }`; an async driver's `settled`
 * promise is awaited before each assertion.
 *
 * `runInjectionConformance` is the optional third half - failure injection and
 * async settle - and only a probe that can honestly provide those runs it.
 *
 * `create` must return a fresh surface (with a fresh probe) per call. Content
 * is always seeded per test, never assumed from the substrate.
 */
import {
    ApplyFailureReason,
    ApplyResult,
    EditingSurface,
    KeySpec,
    Offset,
} from "../src/vim/surface/contract"

/** Test-only instrumentation every driver must provide. Nothing here is
 * part of the engine-facing contract. */
export interface SurfaceProbe {
    /** Current document version. Changes on every applied edit, undo, redo
     * and external mutation. */
    version(): number
    /** Number of undo steps currently on the undo stack. */
    undoSteps(): number
    /** Replace the whole text without an EditPlan, simulating a page
     * mutation; bumps the version and invalidates outstanding snapshots. */
    externalMutate(text: string): void
    /** KeySpecs passed to nativeKey(), in call order. */
    nativeKeys(): KeySpec[]
    /** Whether focus() has been called on the surface. */
    focused(): boolean
    /** Offsets passed to reveal(), in call order. */
    reveals(): Offset[]
    /** Label of every successful apply, in apply order. Applies inside a
     * transaction report the outermost transaction label. */
    applyLabels(): string[]
    /** Optional per-snapshot computation counters. When present, the
     * memoisation test asserts that text(), lines() and units() each run at
     * most once per snapshot. */
    computeCounts?(): { text: number; lines: number; units: number }
}

/** Extra instrumentation only a driver that can inject failures and model
 * async settle may offer. Such a driver opts into runInjectionConformance(). */
export interface SurfaceInjectionProbe extends SurfaceProbe {
    /** Make the next apply fail with `reason` and change nothing. */
    failNextApply(reason: ApplyFailureReason): void
    /** Turn async settle on or off. While on, successful applies carry a
     * `settled` promise that resolves after the substrate has committed. */
    setAsyncSettle(enabled: boolean): void
}

/** One fresh surface plus its probe, and optionally a substrate-level seed
 * for drivers whose `apply` is deliberately not implemented yet. */
export interface SurfaceFixture {
    surface: EditingSurface
    probe: SurfaceProbe
    /** Seed the substrate directly. Used by DomSurface, whose whole-document
     * text form carries one block separator per block and whose multi-block
     * fixtures must be built as blocks, not spliced through one insert. */
    seed?(text: string, selection?: { anchor: Offset; head?: Offset }): void
    /** Normalise a driver's documented whole-text form for equality with the
     * contract's plain text. The DOM substrate's `editorText` ends each block
     * with a separator, so its text carries one trailing "\n" per trailing
     * block; every other driver's text is already exact. */
    wholeText?(text: string): string
}

interface EditorCheckpoint {
    text: string
    selection: { anchor: Offset; head: Offset }
    version: number
    undoSteps: number
}

function checkpoint(
    surface: EditingSurface,
    probe: SurfaceProbe,
): EditorCheckpoint {
    const snapshot = surface.snapshot()
    return {
        text: snapshot.text(),
        selection: {
            anchor: snapshot.selection.anchor,
            head: snapshot.selection.head,
        },
        version: probe.version(),
        undoSteps: probe.undoSteps(),
    }
}

function expectCheckpoint(
    surface: EditingSurface,
    probe: SurfaceProbe,
    expected: EditorCheckpoint,
): void {
    expect(checkpoint(surface, probe)).toEqual(expected)
}

/** Replace the whole document through the write contract. */
function seedThroughApply(
    surface: EditingSurface,
    text: string,
    selection: { anchor: Offset; head?: Offset } = { anchor: 0 },
): void {
    const length = surface.snapshot().text().length
    const result = surface.apply({
        from: 0,
        to: length,
        text,
        select: selection,
    })
    if (!result.applied) {
        throw new Error(`seed apply failed: ${result.reason}`)
    }
}

/** Seed whichever way the fixture supports. */
function seedFixture(
    fixture: SurfaceFixture,
    text: string,
    selection: { anchor: Offset; head?: Offset } = { anchor: 0 },
): void {
    if (fixture.seed) {
        fixture.seed(text, selection)
        return
    }
    seedThroughApply(fixture.surface, text, selection)
}

/** The fixture's whole text in the contract's plain form. */
function wholeTextOf(fixture: SurfaceFixture, surface: EditingSurface): string {
    const text = surface.snapshot().text()
    return fixture.wholeText ? fixture.wholeText(text) : text
}

/** Await a driver's async settle before asserting on the substrate. A
 * synchronous driver returns no `settled` and resolves immediately. */
async function settleResult(result: ApplyResult): Promise<ApplyResult> {
    if (result.applied && result.settled) await result.settled
    return result
}

export function runSurfaceConformance(
    displayName: string,
    create: () => SurfaceFixture,
): void {
    describe(displayName, () => {
        describe("snapshot", () => {
            test("caretBlock is eager and reports the caret's logical line", () => {
                const fixture = create()
                seedFixture(fixture, "one\ntwo\nthree", { anchor: 6 })

                const snapshot = fixture.surface.snapshot()
                expect(snapshot.caretBlock).toMatchObject({
                    text: "two",
                    caret: 2,
                    from: 4,
                    to: 7,
                })
                expect(snapshot.caretBlock.id).toBeDefined()
            })

            test("text, lines and units are each computed at most once", () => {
                const fixture = create()
                seedFixture(fixture, "a\nb")
                const { surface, probe } = fixture
                if (!probe.computeCounts) return

                const before = probe.computeCounts()
                const snapshot = surface.snapshot()
                expect(probe.computeCounts()).toEqual(before)

                snapshot.text()
                snapshot.text()
                expect(probe.computeCounts().text).toBe(before.text + 1)

                snapshot.lines()
                snapshot.lines()
                expect(probe.computeCounts().lines).toBe(before.lines + 1)

                snapshot.units()
                snapshot.units()
                expect(probe.computeCounts().units).toBe(before.units + 1)
            })

            test("materialised snapshot reads survive an external mutation", () => {
                const fixture = create()
                seedFixture(fixture, "abc", { anchor: 2, head: 1 })
                const { surface, probe } = fixture
                const before = surface.snapshot()
                const version = before.version
                // Force the lazy projections before the substrate moves; the
                // capture is the snapshot's, not the page's later state.
                const text = before.text()
                const selection = before.selection
                const caretBlock = before.caretBlock
                const lines = before.lines()

                probe.externalMutate("xyz")

                expect(before.text()).toBe(text)
                expect(text.trimEnd()).toBe("abc")
                expect(before.selection).toEqual(selection)
                expect(selection).toEqual({ anchor: 2, head: 1 })
                expect(before.version).toBe(version)
                expect(before.caretBlock).toBe(caretBlock)
                expect(before.caretBlock).toMatchObject({
                    text: "abc",
                    caret: 1,
                    from: 0,
                    to: 3,
                })
                expect(before.lines()).toEqual(lines)
                expect(surface.snapshot().text().trimEnd()).toBe("xyz")
            })
        })

        describe("selection", () => {
            test("anchor/head direction survives snapshot() and setSelection()", () => {
                const fixture = create()
                seedFixture(fixture, "abcdef")
                const { surface } = fixture

                expect(surface.setSelection(5, 2)).toBe(true)
                expect(surface.snapshot().selection).toEqual({
                    anchor: 5,
                    head: 2,
                })

                expect(surface.setSelection(1, 4)).toBe(true)
                expect(surface.snapshot().selection).toEqual({
                    anchor: 1,
                    head: 4,
                })
            })

            test("setSelection(anchor) collapses to the anchor", () => {
                const fixture = create()
                seedFixture(fixture, "abcdef")
                const { surface } = fixture

                expect(surface.setSelection(4, 1)).toBe(true)
                expect(surface.setSelection(3)).toBe(true)
                expect(surface.snapshot().selection).toEqual({
                    anchor: 3,
                    head: 3,
                })
            })

            test("setCaretInBlock writes a block-relative offset from a fresh snapshot", () => {
                const fixture = create()
                seedFixture(fixture, "one\ntwo\nthree", { anchor: 6 })
                const { surface } = fixture

                const snapshot = surface.snapshot()
                const block = snapshot.caretBlock
                expect(block.text).toBe("two")
                expect(block.caret).toBe(2)
                expect(surface.setCaretInBlock).toBeDefined()
                if (!surface.setCaretInBlock) return

                expect(surface.setCaretInBlock(block.id, 0)).toBe(true)
                const moved = surface.snapshot()
                expect(moved.selection).toEqual({ anchor: 4, head: 4 })
                expect(moved.caretBlock).toMatchObject({
                    text: "two",
                    caret: 0,
                    from: 4,
                    to: 7,
                })
            })
        })

        describe("lines", () => {
            test("LineSpan.next chains adjacent lines and ends at the text length", () => {
                const fixture = create()
                seedFixture(fixture, "alpha\nbeta\ngamma")

                const text = fixture.surface.snapshot().text()
                const lines = fixture.surface.snapshot().lines()
                expect(lines[0]).toEqual({ from: 0, to: 5, next: 6 })
                expect(lines[1]).toEqual({ from: 6, to: 10, next: 11 })
                expect(lines[2].from).toBe(11)
                expect(lines[2].to).toBe(16)
                for (let i = 0; i < lines.length - 1; i++) {
                    expect(lines[i].next).toBe(lines[i + 1].from)
                }
                expect(lines[lines.length - 1].next).toBe(text.length)
            })

            test("a trailing newline leaves a final empty line", () => {
                const fixture = create()
                seedFixture(fixture, "abc\n")

                const lines = fixture.surface.snapshot().lines()
                expect(lines).toEqual([
                    { from: 0, to: 3, next: 4 },
                    { from: 4, to: 4, next: 4 },
                ])
                expect(lines[1].from).toBe(lines[0].next)
                expect(lines[lines.length - 1].next).toBe(
                    fixture.surface.snapshot().text().length,
                )
            })
        })

        describe("capabilities", () => {
            test("reports a complete, stable capability set", () => {
                const { surface } = create()
                const capabilities = surface.capabilities

                expect(["flat", "dom", "model"]).toContain(
                    capabilities.substrate,
                )
                expect(["always", "versioned"]).toContain(
                    capabilities.freshness,
                )
                expect(["none", "probed"]).toContain(capabilities.identity)
                expect(["editor", "execCommand", "keys", "none"]).toContain(
                    capabilities.history,
                )
                expect(["element", "hidden", "none"]).toContain(
                    capabilities.nativeInput,
                )
                expect(typeof capabilities.windowed).toBe("boolean")
                expect(typeof capabilities.selectionDirection).toBe("boolean")
                expect(typeof capabilities.units).toBe("boolean")
                expect(typeof capabilities.wrapping).toBe("boolean")

                surface.snapshot()
                expect(surface.capabilities).toEqual(capabilities)
            })
        })

        describe("UTF-16", () => {
            test("offsets count code units around astral characters", () => {
                const fixture = create()
                seedFixture(fixture, "a😀b", { anchor: 3 })

                const snapshot = fixture.surface.snapshot()
                expect(snapshot.text().trimEnd().length).toBe(4)
                expect(snapshot.selection).toEqual({ anchor: 3, head: 3 })
                expect(snapshot.caretBlock).toMatchObject({
                    text: "a😀b",
                    caret: 3,
                    from: 0,
                    to: 4,
                })
            })

            test("line spans use code-unit offsets", () => {
                const fixture = create()
                seedFixture(fixture, "😀\n😀")

                const text = fixture.surface.snapshot().text()
                const lines = fixture.surface.snapshot().lines()
                expect(lines[0]).toEqual({ from: 0, to: 2, next: 3 })
                expect(lines[1]).toEqual({ from: 3, to: 5, next: text.length })
            })
        })
    })
}

/** The write half of the conformance suite. Seeding goes through the
 * fixture's direct seed when it has one (the DOM substrate's multi-block
 * form), otherwise through `apply`, because a driver in this tier must have
 * an honest write channel. `options.history: false` skips the undo-ledger
 * group for a driver that delegates history to the page (`history: "none"`). */
export function runWriteConformance(
    displayName: string,
    create: () => SurfaceFixture,
    options: { history?: boolean } = {},
): void {
    describe(`${displayName} (writes)`, () => {
        describe("apply", () => {
            test("delete replaces a range with empty text", async () => {
                const fixture = create()
                const { surface, probe } = fixture
                seedFixture(fixture, "hello world")
                const version = probe.version()

                const result = await settleResult(surface.apply({
                    from: 0,
                    to: 5,
                    text: "",
                    select: { anchor: 0 },
                }))

                expect(result.applied).toBe(true)
                if (!result.applied) throw new Error(result.reason)
                expect(result.version).toBe(version + 1)
                expect(wholeTextOf(fixture, surface)).toBe(" world")
                expect(surface.snapshot().selection).toEqual({
                    anchor: 0,
                    head: 0,
                })
            })

            test("insert uses from === to", async () => {
                const fixture = create()
                const { surface } = fixture
                seedFixture(fixture, "abcd")

                const result = await settleResult(surface.apply({
                    from: 2,
                    to: 2,
                    text: "XY",
                    select: { anchor: 4 },
                }))

                expect(result.applied).toBe(true)
                expect(wholeTextOf(fixture, surface)).toBe("abXYcd")
                expect(surface.snapshot().selection).toEqual({
                    anchor: 4,
                    head: 4,
                })
            })

            test("replace splices the range", async () => {
                const fixture = create()
                const { surface } = fixture
                seedFixture(fixture, "abcd")

                const result = await settleResult(surface.apply({
                    from: 1,
                    to: 3,
                    text: "ZZZ",
                    select: { anchor: 4 },
                }))

                expect(result.applied).toBe(true)
                expect(wholeTextOf(fixture, surface)).toBe("aZZZd")
                expect(surface.snapshot().selection).toEqual({
                    anchor: 4,
                    head: 4,
                })
            })

            test("multi-line replace updates the caret block", async () => {
                const fixture = create()
                const { surface } = fixture
                seedFixture(fixture, "one\ntwo")

                const result = await settleResult(surface.apply({
                    from: 0,
                    to: 7,
                    text: "a\nb\nc",
                    select: { anchor: 5 },
                }))

                expect(result.applied).toBe(true)
                const snapshot = surface.snapshot()
                expect(wholeTextOf(fixture, surface)).toBe("a\nb\nc")
                expect(snapshot.selection).toEqual({ anchor: 5, head: 5 })
                expect(snapshot.caretBlock).toMatchObject({
                    text: "c",
                    caret: 1,
                    from: 4,
                    to: 5,
                })
            })

            test("plan.select lands in new-text coordinates; head collapses", async () => {
                const fixture = create()
                const { surface } = fixture
                seedFixture(fixture, "abcd")

                const result = await settleResult(surface.apply({
                    from: 1,
                    to: 1,
                    text: "😀",
                    select: { anchor: 3 },
                }))

                expect(result.applied).toBe(true)
                expect(wholeTextOf(fixture, surface)).toBe("a😀bcd")
                expect(surface.snapshot().selection).toEqual({
                    anchor: 3,
                    head: 3,
                })
            })

            test("the version increments once per apply", async () => {
                const fixture = create()
                const { surface, probe } = fixture
                seedFixture(fixture, "abc")
                const before = probe.version()

                const first = await settleResult(surface.apply({
                    from: 0,
                    to: 0,
                    text: "x",
                    select: { anchor: 1 },
                }))
                if (!first.applied) throw new Error(first.reason)
                expect(first.version).toBe(before + 1)

                const second = await settleResult(surface.apply({
                    from: 1,
                    to: 1,
                    text: "y",
                    select: { anchor: 2 },
                }))
                if (!second.applied) throw new Error(second.reason)
                expect(second.version).toBe(first.version + 1)
                expect(probe.version()).toBe(before + 2)
            })

            test("the plan label is recorded", async () => {
                const fixture = create()
                const { surface, probe } = fixture
                seedFixture(fixture, "abcd")

                const result = await settleResult(surface.apply({
                    from: 0,
                    to: 1,
                    text: "",
                    select: { anchor: 0 },
                    label: "d2w",
                }))

                expect(result.applied).toBe(true)
                const labels = probe.applyLabels()
                expect(labels[labels.length - 1]).toBe("d2w")
            })
        })

        describe("apply failure", () => {
            test("a stale expectation changes nothing", () => {
                const fixture = create()
                const { surface, probe } = fixture
                seedFixture(fixture, "abc")
                const before = checkpoint(surface, probe)
                const staleVersion = probe.version() + 1

                const result = surface.apply(
                    {
                        from: 0,
                        to: 1,
                        text: "X",
                        select: { anchor: 1 },
                    },
                    staleVersion,
                )

                expect(result).toEqual({ applied: false, reason: "stale" })
                expectCheckpoint(surface, probe, before)
            })

            test("out-of-bounds plans are rejected and change nothing", () => {
                const fixture = create()
                const { surface, probe } = fixture
                seedFixture(fixture, "abc")
                const before = checkpoint(surface, probe)
                const length = surface.snapshot().text().length

                const plans = [
                    { from: -1, to: 0, text: "X" },
                    { from: 0, to: length + 1, text: "X" },
                    { from: 3, to: 2, text: "X" },
                ]
                for (const plan of plans) {
                    const result = surface.apply({
                        ...plan,
                        select: { anchor: 0 },
                    })
                    expect(result).toEqual({
                        applied: false,
                        reason: "rejected",
                    })
                }
                expectCheckpoint(surface, probe, before)
            })

            test("an out-of-range select.anchor is rejected and changes nothing", () => {
                const fixture = create()
                const { surface, probe } = fixture
                seedFixture(fixture, "abcdefghij")
                const before = checkpoint(surface, probe)

                const result = surface.apply({
                    from: 5,
                    to: 5,
                    text: "X",
                    select: { anchor: 50 },
                })

                expect(result).toEqual({ applied: false, reason: "rejected" })
                expectCheckpoint(surface, probe, before)
            })

            test("an out-of-range select.head is rejected even with a valid anchor", () => {
                const fixture = create()
                const { surface, probe } = fixture
                seedFixture(fixture, "abcdefghij")
                const before = checkpoint(surface, probe)

                const result = surface.apply({
                    from: 5,
                    to: 5,
                    text: "X",
                    select: { anchor: 2, head: 50 },
                })

                expect(result).toEqual({ applied: false, reason: "rejected" })
                expectCheckpoint(surface, probe, before)
            })

            test("a select exactly at the new text's end is accepted", async () => {
                const fixture = create()
                const { surface } = fixture
                seedFixture(fixture, "abc")

                const result = await settleResult(surface.apply({
                    from: 1,
                    to: 2,
                    text: "XY",
                    select: { anchor: 4 },
                }))

                expect(result.applied).toBe(true)
                expect(wholeTextOf(fixture, surface)).toBe("aXYc")
                expect(surface.snapshot().selection).toEqual({
                    anchor: 4,
                    head: 4,
                })
            })

            test("offset 0 on an empty replacement is accepted", async () => {
                const fixture = create()
                const { surface } = fixture
                seedFixture(fixture, "abc")

                const result = await settleResult(surface.apply({
                    from: 0,
                    to: 3,
                    text: "",
                    select: { anchor: 0 },
                }))

                expect(result.applied).toBe(true)
                expect(wholeTextOf(fixture, surface)).toBe("")
                expect(surface.snapshot().selection).toEqual({
                    anchor: 0,
                    head: 0,
                })
            })
        })

        describe("snapshot immutability under apply", () => {
            test("a snapshot taken before an edit never reflects the edit", async () => {
                const fixture = create()
                const { surface } = fixture
                seedFixture(fixture, "abc", { anchor: 2, head: 1 })
                const before = surface.snapshot()
                const version = before.version
                // Materialise the lazy projections before the edit: the DOM
                // snapshot's selection mapping and text memoise on first read,
                // exactly as the read conformance specifies.
                const beforeText = before.text()
                const beforeLines = before.lines()
                const beforeSelection = before.selection

                await settleResult(surface.apply({
                    from: 0,
                    to: 3,
                    text: "xyz",
                    select: { anchor: 3 },
                }))

                expect(before.text()).toBe(beforeText)
                expect(
                    fixture.wholeText
                        ? fixture.wholeText(beforeText)
                        : beforeText,
                ).toBe("abc")
                expect(before.selection).toEqual(beforeSelection)
                expect(beforeSelection).toEqual({ anchor: 2, head: 1 })
                expect(before.version).toBe(version)
                expect(before.caretBlock).toMatchObject({
                    text: "abc",
                    caret: 1,
                    from: 0,
                    to: 3,
                })
                expect(before.lines()).toEqual(beforeLines)
                expect(beforeLines[0]).toMatchObject({ from: 0, to: 3 })
                expect(wholeTextOf(fixture, surface)).toBe("xyz")
            })
        })

        if (options.history !== false) {
            describe("history", () => {
                test("one apply is one undo step", () => {
                    const fixture = create()
                    const { surface, probe } = fixture
                    seedFixture(fixture, "abc")
                    const steps = probe.undoSteps()

                    surface.apply({
                        from: 3,
                        to: 3,
                        text: "d",
                        select: { anchor: 4 },
                    })

                    expect(probe.undoSteps()).toBe(steps + 1)
                })

                test("transaction groups N applies into one labelled step", () => {
                    const fixture = create()
                    const { surface, probe } = fixture
                    seedFixture(fixture, "ab")
                    const steps = probe.undoSteps()
                    const textBefore = surface.snapshot().text()

                    surface.transaction("3p", () => {
                        surface.apply({
                            from: 2,
                            to: 2,
                            text: "X",
                            select: { anchor: 3 },
                        })
                        surface.apply({
                            from: 3,
                            to: 3,
                            text: "Y",
                            select: { anchor: 4 },
                        })
                    })

                    expect(probe.undoSteps()).toBe(steps + 1)
                    expect(surface.snapshot().text()).toBe("abXY")
                    const labels = probe.applyLabels()
                    expect(labels.slice(labels.length - 2)).toEqual(["3p", "3p"])

                    expect(surface.undo()).toBe(true)
                    expect(surface.snapshot().text()).toBe(textBefore)
                    expect(probe.undoSteps()).toBe(steps)
                })

                test("nested transactions flatten into the outermost label", () => {
                    const fixture = create()
                    const { surface, probe } = fixture
                    seedFixture(fixture, "ab")
                    const steps = probe.undoSteps()

                    surface.transaction("outer", () => {
                        surface.apply({
                            from: 2,
                            to: 2,
                            text: "1",
                            select: { anchor: 3 },
                            label: "inner-a",
                        })
                        surface.transaction("nested", () => {
                            surface.apply({
                                from: 3,
                                to: 3,
                                text: "2",
                                select: { anchor: 4 },
                                label: "inner-b",
                            })
                        })
                    })

                    expect(probe.undoSteps()).toBe(steps + 1)
                    expect(surface.snapshot().text()).toBe("ab12")
                    const labels = probe.applyLabels()
                    expect(labels.slice(labels.length - 2)).toEqual([
                        "outer",
                        "outer",
                    ])
                })

                test("undo and redo round-trip the text", () => {
                    const fixture = create()
                    const { surface } = fixture
                    seedFixture(fixture, "one")
                    const original = surface.snapshot().text()

                    surface.apply({
                        from: 0,
                        to: 3,
                        text: "two",
                        select: { anchor: 3 },
                    })
                    expect(surface.snapshot().text()).toBe("two")

                    expect(surface.undo()).toBe(true)
                    expect(surface.snapshot().text()).toBe(original)
                    expect(surface.redo()).toBe(true)
                    expect(surface.snapshot().text()).toBe("two")
                })

                test("undo past the stack returns false, as does empty redo", () => {
                    const { surface } = create()
                    let guard = 1000
                    while (surface.undo() && guard-- > 0) {
                        // Drain the stack.
                    }
                    expect(surface.undo()).toBe(false)

                    guard = 1000
                    while (surface.redo() && guard-- > 0) {
                        // Drain the redo stack.
                    }
                    expect(surface.redo()).toBe(false)
                })

                test("undo restores the selection together with the text", () => {
                    const fixture = create()
                    const { surface } = fixture
                    seedFixture(fixture, "abcdef", { anchor: 1, head: 1 })
                    const original = surface.snapshot()

                    surface.apply({
                        from: 0,
                        to: 3,
                        text: "XYZ",
                        select: { anchor: 5, head: 2 },
                    })
                    expect(surface.snapshot().selection).toEqual({
                        anchor: 5,
                        head: 2,
                    })

                    expect(surface.undo()).toBe(true)
                    const restored = surface.snapshot()
                    expect(restored.text()).toBe(original.text())
                    expect(restored.selection).toEqual(original.selection)
                })
            })
        }

        describe("UTF-16 writes", () => {
            test("edits count code units around astral characters", async () => {
                const fixture = create()
                const { surface } = fixture
                seedFixture(fixture, "a😀b", { anchor: 3 })

                const deleted = await settleResult(surface.apply({
                    from: 1,
                    to: 3,
                    text: "X",
                    select: { anchor: 2 },
                }))
                expect(deleted.applied).toBe(true)
                expect(wholeTextOf(fixture, surface)).toBe("aXb")

                const inserted = await settleResult(surface.apply({
                    from: 1,
                    to: 1,
                    text: "😀",
                    select: { anchor: 3 },
                }))
                expect(inserted.applied).toBe(true)
                expect(wholeTextOf(fixture, surface)).toBe("a😀Xb")
                expect(wholeTextOf(fixture, surface).length).toBe(5)
                expect(surface.snapshot().selection).toEqual({
                    anchor: 3,
                    head: 3,
                })
            })
        })
    })
}

/** The optional half of the conformance suite: failure injection and async
 * settle. Only a driver whose probe can honestly inject a failed apply or
 * carry a settle promise runs this, so no driver silently skips it. */
export function runInjectionConformance(
    displayName: string,
    create: () => { surface: EditingSurface; probe: SurfaceInjectionProbe },
): void {
    describe(`${displayName} (injection)`, () => {
        describe("apply failure", () => {
            test("an injected failure changes nothing", () => {
                const reasons: ApplyFailureReason[] = [
                    "stale",
                    "rejected",
                    "unsupported",
                ]
                for (const reason of reasons) {
                    const { surface, probe } = create()
                    seedThroughApply(surface, "abc")
                    const before = checkpoint(surface, probe)
                    probe.failNextApply(reason)

                    const result = surface.apply({
                        from: 0,
                        to: 1,
                        text: "X",
                        select: { anchor: 1 },
                    })

                    expect(result).toEqual({ applied: false, reason })
                    expectCheckpoint(surface, probe, before)
                }
            })
        })

        describe("settled", () => {
            test("async apply resolves its settled promise and stays usable", async () => {
                const { surface, probe } = create()
                probe.setAsyncSettle(true)

                const initial = surface.snapshot().text()
                const result = surface.apply({
                    from: 0,
                    to: initial.length,
                    text: "async",
                    select: { anchor: 0 },
                })
                if (!result.applied) throw new Error(result.reason)

                expect(result.settled).toBeInstanceOf(Promise)
                await result.settled
                expect(surface.snapshot().text()).toBe("async")

                expect(surface.setSelection(1, 2)).toBe(true)
                const second = surface.apply({
                    from: 0,
                    to: 1,
                    text: "A",
                    select: { anchor: 1 },
                })
                if (!second.applied) throw new Error(second.reason)
                if (second.settled) await second.settled
                expect(surface.snapshot().text()).toBe("Async")
            })
        })
    })
}
