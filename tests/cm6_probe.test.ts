/// <reference types="jest" />
/** CM6 discovery, health and caching: the probe chain, the rich fallback, the
 * read-only decline and the document-version cache. */
import { adapterFor, forgetAdapter } from "../src/editor/resolve"
import { CM6Adapter } from "../src/editor/cm6"
import { RichAdapter } from "../src/editor/rich"
import { makeFakeCM6 } from "./cm6_fixture"
import {
    caretAt,
    installContentEditable,
    removeContentEditable,
} from "./test_helpers"

beforeEach(() => installContentEditable())
afterEach(() => {
    removeContentEditable()
    delete (window as any).view
    delete (window as any).EditorView
    document.body.innerHTML = ""
})

test("an exposed page handle resolves the adapter", () => {
    const fake = makeFakeCM6()
    fake.expose("window")
    expect(CM6Adapter.for(fake.content)).toBeInstanceOf(CM6Adapter)
})

test("the bridge never evaluates a string, so a page CSP cannot block it", () => {
    const fake = makeFakeCM6()
    fake.reset("alpha", 0, 0)
    const original = window.eval
    const evalSpy = jest.fn(() => {
        throw new EvalError("call to eval() blocked by CSP")
    })
    ;(window as any).eval = evalSpy
    try {
        const adapter = CM6Adapter.for(fake.content)
        expect(adapter).toBeInstanceOf(CM6Adapter)
        expect(adapter!.caretLineText()).toBe("alpha")
    } finally {
        ;(window as any).eval = original
    }
    expect(evalSpy).not.toHaveBeenCalled()
})

test("EditorView.findFromDOM resolves the adapter", () => {
    const fake = makeFakeCM6()
    fake.expose("editorview")
    expect(CM6Adapter.for(fake.content)).toBeInstanceOf(CM6Adapter)
})

test("the tile back-reference resolves the adapter", () => {
    const fake = makeFakeCM6()
    fake.expose("tile")
    expect(CM6Adapter.for(fake.content)).toBeInstanceOf(CM6Adapter)
})

test("a missing view returns null and leaves the rich adapter available", () => {
    const fake = makeFakeCM6()
    fake.expose("none")
    expect(CM6Adapter.for(fake.content)).toBeNull()

    fake.content.textContent = "alpha"
    caretAt(fake.content.firstChild!, 0)
    forgetAdapter(fake.content)
    const adapter = adapterFor(fake.content)
    expect(adapter).toBeInstanceOf(RichAdapter)
})

test("a bridge resolved from a rendered line follows the content host", () => {
    const fake = makeFakeCM6()
    fake.expose("window")
    fake.reset("alpha", 0, 0)
    const line = document.createElement("div")
    line.className = "cm-line"
    const leaf = document.createElement("span")
    leaf.textContent = "alpha"
    line.append(leaf)
    fake.content.append(line)

    const adapter = CM6Adapter.for(leaf)
    expect(adapter).toBeInstanceOf(CM6Adapter)
    line.remove()
    // CM6 recycles rendered lines while scrolling; the adapter must still
    // read the document after the clicked node is gone.
    expect(adapter!.caretLineText()).toBe("alpha")
})

test("adapters are shared across CM6's recycled line targets", () => {
    const fake = makeFakeCM6()
    fake.expose("window")
    fake.reset("alpha", 0, 0)
    const line = (text: string): HTMLElement => {
        const element = document.createElement("div")
        element.className = "cm-line"
        element.setAttribute("contenteditable", "true")
        element.textContent = text
        fake.content.append(element)
        return element
    }
    const first = line("alpha")
    const second = line("beta")

    const adapter = adapterFor(first)
    expect(adapter).toBeInstanceOf(CM6Adapter)
    expect(adapterFor(second)).toBe(adapter)
})

test("a read-only view reads but declines edits", async () => {
    const fake = makeFakeCM6()
    fake.readOnly = true
    fake.reset("abc", 1, 1)
    const adapter = CM6Adapter.for(fake.content)
    if (!adapter) throw new Error("CM6 fixture did not resolve")

    expect(adapter.caretLineText()).toBe("abc")
    expect(await adapter.deleteChars(1)).toEqual({
        ok: false,
        reason: "unsupported",
    })
    expect(fake.text).toBe("abc")
})

test("a view that drops the transaction declines the edit", async () => {
    const fake = makeFakeCM6()
    fake.reset("abc", 0, 0)
    fake.rejectChanges = true
    const adapter = CM6Adapter.for(fake.content)
    if (!adapter) throw new Error("CM6 fixture did not resolve")

    expect(await adapter.deleteChars(1)).toEqual({
        ok: false,
        reason: "unsupported",
    })
    expect(fake.text).toBe("abc")
})

test("selection-only commands reuse the cached document text", async () => {
    const fake = makeFakeCM6()
    fake.reset("alpha beta", 0, 0)
    const adapter = CM6Adapter.for(fake.content)
    if (!adapter) throw new Error("CM6 fixture did not resolve")

    expect(adapter.caretLineText()).toBe("alpha beta")
    expect(fake.docReads).toBe(1)

    expect(adapter.move("forward_char", 1, false)).toBe(true)
    expect(fake.docReads).toBe(1)

    // The edit reads the model from the cache; only the read after the
    // transaction has a new document version and transfers the text.
    expect((await adapter.deleteChars(1)).ok).toBe(true)
    expect(fake.docReads).toBe(1)
    expect(adapter.caretLineText()).toBe("apha beta")
    expect(fake.docReads).toBe(2)
})
