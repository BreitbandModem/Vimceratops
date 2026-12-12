import {
    FakeSurface,
    FakeSurfaceOptions,
    FakeSurfaceProbe,
} from "../src/vim/surface/testing/fake"
import {
    runInjectionConformance,
    runSurfaceConformance,
    runWriteConformance,
} from "./surface_conformance"

function make(options: FakeSurfaceOptions = {}): {
    surface: FakeSurface
    probe: FakeSurfaceProbe
} {
    const surface = new FakeSurface(options)
    return { surface, probe: new FakeSurfaceProbe(surface) }
}

runSurfaceConformance("FakeSurface", () => make())
runWriteConformance("FakeSurface", () => make())
runInjectionConformance("FakeSurface", () => make())

describe("FakeSurface specifics", () => {
    test("starts empty at offset 0 with the flat/fresh defaults", () => {
        const { surface, probe } = make()

        expect(surface.id).toBe("fake-surface")
        expect(surface.capabilities).toEqual({
            substrate: "flat",
            freshness: "always",
            identity: "none",
            windowed: false,
            history: "editor",
            selectionDirection: true,
            units: true,
            wrapping: false,
            nativeInput: "element",
        })

        const snapshot = surface.snapshot()
        expect(snapshot.text()).toBe("")
        expect(snapshot.selection).toEqual({ anchor: 0, head: 0 })
        expect(snapshot.lines()).toEqual([{ from: 0, to: 0, next: 0 }])
        expect(snapshot.units()).toEqual([{ from: 0, to: 0, kind: "block" }])
        expect(probe.version()).toBe(0)
        expect(probe.undoSteps()).toBe(0)
    })

    test("honours initial text, directional selection and capability overrides", () => {
        const { surface } = make({
            id: "custom",
            text: "one\ntwo",
            selection: { anchor: 6, head: 4 },
            capabilities: {
                substrate: "model",
                freshness: "versioned",
                windowed: true,
            },
        })

        expect(surface.id).toBe("custom")
        expect(surface.capabilities).toEqual({
            substrate: "model",
            freshness: "versioned",
            identity: "none",
            windowed: true,
            history: "editor",
            selectionDirection: true,
            units: true,
            wrapping: false,
            nativeInput: "element",
        })
        expect(surface.snapshot().selection).toEqual({
            anchor: 6,
            head: 4,
        })
        expect(surface.snapshot().caretBlock).toEqual({
            id: 4,
            text: "two",
            caret: 0,
            from: 4,
            to: 7,
        })
    })

    test("memoisation counters only advance on first access per snapshot", () => {
        const { surface, probe } = make({ text: "a\nb" })

        expect(probe.computeCounts()).toEqual({
            text: 0,
            lines: 0,
            units: 0,
        })

        const snapshot = surface.snapshot()
        expect(probe.computeCounts()).toEqual({
            text: 0,
            lines: 0,
            units: 0,
        })

        expect(snapshot.text()).toBe("a\nb")
        expect(snapshot.text()).toBe("a\nb")
        expect(snapshot.text()).toBe("a\nb")
        expect(probe.computeCounts().text).toBe(1)

        snapshot.lines()
        snapshot.lines()
        expect(probe.computeCounts().lines).toBe(1)

        snapshot.units()
        snapshot.units()
        expect(probe.computeCounts().units).toBe(1)

        surface.snapshot().text()
        surface.snapshot().text()
        expect(probe.computeCounts().text).toBe(3)
    })

    test("snapshots stay immutable across multiple applies", () => {
        const { surface } = make({
            text: "one\ntwo",
            selection: { anchor: 2 },
        })
        const before = surface.snapshot()
        const version = before.version

        surface.apply({
            from: 0,
            to: 3,
            text: "ONE",
            select: { anchor: 1 },
        })
        surface.apply({
            from: 4,
            to: 4,
            text: "!",
            select: { anchor: 5 },
        })

        expect(before.version).toBe(version)
        expect(before.text()).toBe("one\ntwo")
        expect(before.selection).toEqual({ anchor: 2, head: 2 })
        expect(before.caretBlock).toEqual({
            id: 0,
            text: "one",
            caret: 2,
            from: 0,
            to: 3,
        })
        expect(before.lines()).toEqual([
            { from: 0, to: 3, next: 4 },
            { from: 4, to: 7, next: 7 },
        ])
        expect(before.units()).toEqual([
            { from: 0, to: 3, kind: "block" },
            { from: 4, to: 7, kind: "block" },
        ])

        expect(surface.snapshot().text()).toBe("ONE\n!two")
    })

    test("custom units may span multiple roots and overlap lines", () => {
        const units = [
            { from: 0, to: 3, kind: "item" as const },
            { from: 2, to: 7, kind: "block" as const },
            { from: 4, to: 4, kind: "item" as const },
        ]
        const { surface, probe } = make({ text: "a\nbbbb\nc", units })
        const snapshot = surface.snapshot()

        expect(snapshot.units()).toEqual(units)
        expect(snapshot.units()).not.toBe(units)
        expect(snapshot.units()[0]).not.toBe(units[0])
        expect(probe.computeCounts().units).toBe(1)
        snapshot.units()
        expect(probe.computeCounts().units).toBe(1)
    })

    test("externalMutate bumps the version, clamps selection and keeps snapshots", () => {
        const { surface, probe } = make({
            text: "old",
            selection: { anchor: 2, head: 1 },
        })
        const before = surface.snapshot()
        const version = probe.version()
        const steps = probe.undoSteps()

        probe.externalMutate("newer")
        expect(probe.version()).toBe(version + 1)
        expect(probe.undoSteps()).toBe(steps)
        expect(before.text()).toBe("old")
        expect(surface.snapshot().text()).toBe("newer")
        expect(surface.snapshot().selection).toEqual({
            anchor: 2,
            head: 1,
        })

        probe.externalMutate("x")
        expect(surface.snapshot().selection).toEqual({
            anchor: 1,
            head: 1,
        })
        expect(surface.snapshot().text()).toBe("x")
    })

    test("transaction labels flatten into one undo step, nested or not", () => {
        const { surface, probe } = make({ text: "ab" })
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
        expect(probe.applyLabels()).toEqual(["outer", "outer"])
        expect(surface.snapshot().text()).toBe("ab12")

        expect(surface.undo()).toBe(true)
        expect(surface.snapshot().text()).toBe("ab")
    })

    test("a transaction with no applies records no undo step", () => {
        const { surface, probe } = make({ text: "ab" })
        const steps = probe.undoSteps()

        surface.transaction("empty", () => {})
        expect(probe.undoSteps()).toBe(steps)
    })

    test("records nativeKey specs, focus and reveal calls", () => {
        const { surface, probe } = make()

        expect(surface.nativeKey({ key: "a", ctrlKey: true })).toBe(true)
        expect(surface.nativeKey({ key: "Enter", keypress: false })).toBe(true)
        surface.focus()
        surface.reveal(3)
        surface.reveal(1)

        expect(probe.nativeKeys()).toEqual([
            { key: "a", ctrlKey: true },
            { key: "Enter", keypress: false },
        ])
        expect(probe.focused()).toBe(true)
        expect(probe.reveals()).toEqual([3, 1])
    })

    test("an injected failure is consumed by exactly one apply", () => {
        const { surface, probe } = make({ text: "ab" })
        probe.failNextApply("unsupported")

        expect(
            surface.apply({
                from: 0,
                to: 1,
                text: "X",
                select: { anchor: 1 },
            }),
        ).toEqual({ applied: false, reason: "unsupported" })

        const result = surface.apply({
            from: 0,
            to: 1,
            text: "X",
            select: { anchor: 1 },
        })
        expect(result.applied).toBe(true)
        expect(surface.snapshot().text()).toBe("Xb")
    })

    test("an omitted plan.select collapses at the replacement start", () => {
        const { surface } = make({ text: "abcd" })

        const result = surface.apply({ from: 1, to: 2, text: "XYZ" })
        expect(result.applied).toBe(true)
        expect(surface.snapshot().text()).toBe("aXYZcd")
        expect(surface.snapshot().selection).toEqual({
            anchor: 1,
            head: 1,
        })
    })

    test("sync applies carry no settled field", () => {
        const { surface } = make({ text: "abc" })

        const result = surface.apply({
            from: 0,
            to: 3,
            text: "x",
            select: { anchor: 1 },
        })
        if (!result.applied) throw new Error(result.reason)
        expect(result.settled).toBeUndefined()
    })

    test("setSelection rejects offsets outside the document", () => {
        const { surface } = make({ text: "abc" })

        expect(surface.setSelection(-1)).toBe(false)
        expect(surface.setSelection(4)).toBe(false)
        expect(surface.setSelection(1, 9)).toBe(false)
        expect(surface.setSelection(1, 2)).toBe(true)
        expect(surface.snapshot().selection).toEqual({
            anchor: 1,
            head: 2,
        })
    })
})
