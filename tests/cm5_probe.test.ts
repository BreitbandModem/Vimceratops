/// <reference types="jest" />
/** CM5 bridge/adapter specifics beyond the shared conformance suite: the
 * page-realm probe, read-only and rejected edits, the version cache, focus
 * and reveal, and the rule that the hidden input is never the document. */
import { CM5Adapter } from "../src/editor/cm5"
import { makeFakeCM5 } from "./cm5_fixture"

function adapterFor(fake: ReturnType<typeof makeFakeCM5>): CM5Adapter {
    const adapter = CM5Adapter.for(fake.input)
    if (!adapter) throw new Error("CM5 fixture did not resolve")
    return adapter
}

test("resolves through the wrapper's CodeMirror expando", () => {
    const fake = makeFakeCM5()
    fake.reset("alpha")
    expect(CM5Adapter.for(fake.input)?.id).toBe("cm5")
    fake.expose(false)
    expect(CM5Adapter.for(fake.input)).toBeNull()
})

test("the hidden input's value is not the document", () => {
    const fake = makeFakeCM5()
    fake.reset("alpha beta")
    // CM5's TextareaInput.reset() leaves the input empty (or holding only the
    // selection); motions must still operate on the instance's document.
    ;(fake.input as HTMLTextAreaElement).value = ""
    const adapter = adapterFor(fake)
    expect(adapter.move("forward_word", 1, false)).toBe(true)
    expect(fake.head).toBe("alpha ".length)
    expect(fake.anchor).toBe("alpha ".length)
    expect(adapter.caretLineText()).toBe("alpha beta")
})

test("read-only instances permit motions but decline edits", async () => {
    const fake = makeFakeCM5()
    fake.reset("alpha")
    fake.readOnly = true
    const adapter = adapterFor(fake)
    expect(adapter.move("forward_char", 1, false)).toBe(true)
    expect(fake.head).toBe(1)
    const result = await adapter.deleteChars(1)
    expect(result).toEqual({ ok: false, reason: "unsupported" })
    expect(fake.text).toBe("alpha")
})

test("a change cancelled by the page is reported as unsupported", async () => {
    const fake = makeFakeCM5()
    fake.reset("alpha")
    fake.rejectChanges = true
    const adapter = adapterFor(fake)
    const result = await adapter.deleteChars(1)
    expect(result).toEqual({ ok: false, reason: "unsupported" })
    expect(fake.text).toBe("alpha")
    expect(fake.head).toBe(0)
})

test("motions reuse the cached document until CM5's generation changes", () => {
    const fake = makeFakeCM5()
    fake.reset("alpha beta")
    const adapter = adapterFor(fake)
    expect(adapter.move("forward_char", 1, false)).toBe(true)
    expect(adapter.move("forward_word", 1, false)).toBe(true)
    expect(fake.docReads).toBe(1)

    return adapter.deleteChars(1).then(result => {
        expect(result.ok).toBe(true)
        // The edit itself read the cached document; the next read sees the
        // new generation and re-serialises once.
        expect(fake.docReads).toBe(1)
        expect(adapter.move("forward_char", 1, false)).toBe(true)
        expect(fake.docReads).toBe(2)
        expect(adapter.move("forward_char", 1, false)).toBe(true)
        expect(fake.docReads).toBe(2)
    })
})

test("focus and reveal go through CM5's own APIs", () => {
    const fake = makeFakeCM5()
    fake.reset("alpha beta")
    const adapter = adapterFor(fake)
    adapter.move("forward_word", 1, false)
    adapter.focus()
    adapter.reveal()
    expect(fake.focused).toBe(true)
    expect(fake.focusCount).toBe(1)
    expect(fake.scrollOffsets).toEqual(["alpha ".length])
})

test("undo with no history declines, then restores and reapplies", async () => {
    const fake = makeFakeCM5()
    fake.reset("abc")
    const adapter = adapterFor(fake)
    expect(await adapter.undo()).toBe(false)

    await adapter.deleteChars(1)
    expect(fake.text).toBe("bc")
    expect(await adapter.undo()).toBe(true)
    expect(fake.text).toBe("abc")
    expect(await adapter.redo()).toBe(true)
    expect(fake.text).toBe("bc")
})

test("a recreated wrapper instance is re-resolved, not cached", () => {
    const fake = makeFakeCM5()
    fake.reset("alpha")
    const adapter = adapterFor(fake)
    ;(fake.root as any).CodeMirror = {
        ...fake.cm,
        getWrapperElement: () => document.createElement("div"),
    }
    expect(adapter.move("forward_char", 1, false)).toBe(false)

    ;(fake.root as any).CodeMirror = fake.cm
    expect(adapter.move("forward_char", 1, false)).toBe(true)
})

test("a disconnected editor declines every operation", () => {
    const fake = makeFakeCM5()
    fake.reset("alpha")
    const adapter = adapterFor(fake)
    fake.root.remove()
    expect(adapter.move("forward_char", 1, false)).toBe(false)
    expect(adapter.selectionText()).toBeNull()
    expect(adapter.caretLineText()).toBe("")
})
