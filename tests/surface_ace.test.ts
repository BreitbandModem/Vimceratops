/**
 * AceSurface against a jsdom page-realm double. Ace itself is a browser
 * component; this file supplies just enough of `container.env.editor` for
 * the driver's compiled bridge to read and write a string document. The
 * read conformance suite runs here so `setCaretInBlock` is pinned on the
 * model substrate too; the real editor and its write channel are covered by
 * the sandbox matrix.
 */
import { AceSurface } from "../src/editor/ace_surface"
import { Offset } from "../src/vim/surface/contract"
import {
    SurfaceFixture,
    SurfaceProbe,
    runSurfaceConformance,
} from "./surface_conformance"

import { FakeAce, makeFakeAce } from "./ace_fixture"

class FakeAceProbe implements SurfaceProbe {
    constructor(
        private readonly surface: AceSurface,
        private readonly fake: FakeAce,
    ) {}

    version(): number {
        return (this.surface as any).versionValue
    }

    undoSteps(): number {
        return 0
    }

    externalMutate(text: string): void {
        this.fake.text = text
        this.fake.anchor = Math.min(this.fake.anchor, text.length)
        this.fake.head = Math.min(this.fake.head, text.length)
        ;(this.surface as any).versionValue++
    }


    focused(): boolean {
        return this.fake.focused
    }

    reveals(): Offset[] {
        return [...this.fake.reveals]
    }

    applyLabels(): string[] {
        return []
    }
}

function makeAce(): SurfaceFixture {
    const fake = makeFakeAce()
    const surface = new AceSurface(fake.element, fake.container)
    return { surface, probe: new FakeAceProbe(surface, fake) }
}

runSurfaceConformance("AceSurface", () => makeAce())

test("declares the model capability profile", () => {
    const { surface } = makeAce()
    expect(surface.capabilities).toMatchObject({
        substrate: "model",
        identity: "probed",
        history: "editor",
        nativeInput: "hidden",
    })
})

test("resolves without eval even when the page CSP blocks it", () => {
    const fake = makeFakeAce()
    const original = window.eval
    const evalSpy = jest.fn(() => {
        throw new EvalError("call to eval() blocked by CSP")
    })
    ;(window as any).eval = evalSpy
    try {
        const surface = new AceSurface(fake.element, fake.container)
        expect(surface.probe()).toBe(true)
        fake.text = "alpha beta"
        expect(surface.snapshot().text()).toBe("alpha beta")
        expect(surface.setSelection(5)).toBe(true)
        expect(fake.anchor).toBe(5)
    } finally {
        ;(window as any).eval = original
    }
    // The page object is reached through wrappedJSObject (same realm in
    // jsdom), so no string is ever evaluated.
    expect(evalSpy).not.toHaveBeenCalled()
})
