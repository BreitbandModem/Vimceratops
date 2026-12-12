/**
 * The surface resolver, driven by stub model drivers plus the real DOM driver
 * for the contenteditable fall-through. The Ace driver itself needs a page
 * realm and is verified by the sandbox matrix, so these tests pin only the
 * ordering and fail-through rules: a model surface wins, a driver that
 * declines falls through to the substrate driver, and a mirror whose page
 * realm cannot be reached is an ordinary flat field since the key-only Ace
 * policy retired.
 */
import { EditingSurface } from "../src/vim/surface/contract"
import { FlatSurface } from "../src/vim/surface/drivers/flat"
import { DomSurface, domDriver } from "../src/vim/surface/drivers/dom"
import { SurfaceDriver, surfaceFor } from "../src/vim/surface/resolver"
import { FakeSurface } from "../src/vim/surface/testing/fake"
import { caretAt, installContentEditable, removeContentEditable } from "./test_helpers"

function textarea(markup = '<textarea id="editor"></textarea>'): HTMLTextAreaElement {
    document.body.innerHTML = markup
    return document.getElementById("editor") as HTMLTextAreaElement
}

/** A contenteditable host with a caret inside its first block. */
function richEditor(markup = "<p>rich</p>"): HTMLElement {
    document.body.innerHTML =
        `<div contenteditable="true" id="editor">${markup}</div>`
    const editor = document.getElementById("editor") as HTMLElement
    const block = editor.querySelector("p") ?? editor
    caretAt(block.firstChild ?? block, 0)
    return editor
}

/** A model driver with an optional match predicate and probe counter. */
function driver(
    matches: (elem: HTMLElement) => boolean,
    create: (elem: HTMLElement) => EditingSurface | null,
): SurfaceDriver & { id: string } {
    return { id: "stub-model", substrate: "model", matches, create }
}

describe("surfaceFor ordering", () => {
    beforeEach(() => {
        installContentEditable()
    })

    afterEach(() => {
        removeContentEditable()
        document.getSelection()?.removeAllRanges()
        document.body.innerHTML = ""
    })

    test("a model surface wins over the flat driver", () => {
        const element = textarea()
        const model = new FakeSurface({ id: "model", text: "ace" })
        const modelDriver = driver(() => true, () => model)

        expect(surfaceFor(element, [modelDriver])).toBe(model)
    })

    test("a model driver that declines falls through to flat", () => {
        const element = textarea()
        const modelDriver = driver(() => true, () => null)

        expect(surfaceFor(element, [modelDriver])).toBeInstanceOf(FlatSurface)
    })

    test("a throwing driver declines without escaping", () => {
        const element = textarea()
        const modelDriver = driver(
            () => {
                throw new Error("finder drifted")
            },
            () => null,
        )

        expect(surfaceFor(element, [modelDriver])).toBeInstanceOf(FlatSurface)
    })

    test("no driver and no flat surface is null", () => {
        const div = document.createElement("div")
        div.contentEditable = "true"
        document.body.appendChild(div)

        expect(surfaceFor(div, [])).toBeNull()
        expect(surfaceFor(null, [])).toBeNull()
    })

    test("the default resolver serves a contenteditable host through dom", () => {
        const editor = richEditor()

        expect(surfaceFor(editor)).toBeInstanceOf(DomSurface)
    })

    test("a model driver that declines falls through to the dom driver", () => {
        const editor = richEditor()
        const modelDriver = driver(() => true, () => null)

        expect(surfaceFor(editor, [modelDriver, domDriver]))
            .toBeInstanceOf(DomSurface)
    })

    test("a model surface still wins over the dom driver", () => {
        const editor = richEditor()
        const model = new FakeSurface({ id: "model" })
        const modelDriver = driver(() => true, () => model)

        expect(surfaceFor(editor, [modelDriver, domDriver])).toBe(model)
    })

    test("the first matching model driver wins", () => {
        const element = textarea()
        const first = new FakeSurface({ id: "first" })
        const second = new FakeSurface({ id: "second" })
        const drivers = [
            driver(() => true, () => first),
            driver(() => true, () => second),
        ]

        expect(surfaceFor(element, drivers)).toBe(first)
    })
})

describe("model precedence", () => {
    afterEach(() => {
        document.body.innerHTML = ""
    })

    test("an Ace textarea is served by a model surface", () => {
        const element = textarea(
            '<div class="ace_editor"><textarea id="editor"></textarea></div>',
        )
        const model = new FakeSurface({ id: "ace-model" })
        const modelDriver = driver(
            elem => !!elem.closest(".ace_editor"),
            () => model,
        )

        expect(surfaceFor(element, [modelDriver])).toBe(model)
    })

    test("an Ace textarea without a reachable model declines", () => {
        // The textarea inside `.ace_editor` is an input mirror, not a
        // document. When the model driver cannot prove identity, the honest
        // answer is null: commands no-op instead of corrupting the mirror.
        const element = textarea(
            '<div class="ace_editor"><textarea id="editor"></textarea></div>',
        )

        expect(surfaceFor(element, [])).toBeNull()
        expect(surfaceFor(element, [driver(() => false, () => null)]))
            .toBeNull()
    })

    test("an ordinary textarea still resolves through flat", () => {
        const element = textarea()

        expect(surfaceFor(element, [])).toBeInstanceOf(FlatSurface)
    })
})

describe("cache invalidation", () => {
    afterEach(() => {
        document.body.innerHTML = ""
    })

    /** A driver that caches its created surface per element, like the Ace
     * driver. Dropping the entry models a failed page-realm call. */
    function cachingDriver(): SurfaceDriver & {
        probes: () => number
        drop: (elem: HTMLElement) => void
    } {
        let probes = 0
        const cache = new WeakMap<HTMLElement, EditingSurface>()
        return {
            id: "cached-model",
            substrate: "model",
            matches: () => true,
            create(elem) {
                const cached = cache.get(elem)
                if (cached) return cached
                probes++
                const surface = new FakeSurface({ id: "cached" })
                cache.set(elem, surface)
                return surface
            },
            probes: () => probes,
            drop: elem => {
                cache.delete(elem)
            },
        }
    }

    test("a cached surface is reused until the driver drops it", () => {
        const element = textarea()
        const modelDriver = cachingDriver()

        const first = surfaceFor(element, [modelDriver])
        expect(first).toBeInstanceOf(FakeSurface)
        expect(modelDriver.probes()).toBe(1)

        expect(surfaceFor(element, [modelDriver])).toBe(first)
        expect(modelDriver.probes()).toBe(1)
    })

    test("a dropped surface is re-probed on the next resolve", () => {
        const element = textarea()
        const modelDriver = cachingDriver()

        const first = surfaceFor(element, [modelDriver])
        modelDriver.drop(element)

        const second = surfaceFor(element, [modelDriver])
        expect(second).toBeInstanceOf(FakeSurface)
        expect(second).not.toBe(first)
        expect(modelDriver.probes()).toBe(2)
    })
})
