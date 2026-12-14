/// <reference types="jest" />
/** Adapter resolution: Docs' contenteditable mirror, plain fields and the
 * fail-closed key-only text-input case. */
import {
    adapterFor,
    forgetAdapter,
    setAdapterReporter,
    setResolutionReporter,
} from "../src/editor/resolve"
import { CM5Adapter } from "../src/editor/cm5"
import { FlatAdapter } from "../src/editor/flat"
import { RichAdapter } from "../src/editor/rich"
import { makeFakeCM5 } from "./cm5_fixture"
import {
    caretAt,
    installContentEditable,
    installExecCommand,
    removeContentEditable,
    removeExecCommand,
    textarea,
} from "./test_helpers"

beforeEach(() => {
    installContentEditable()
    installExecCommand()
})
afterEach(() => {
    removeContentEditable()
    removeExecCommand()
    document.body.innerHTML = ""
})

test("a plain textarea resolves to the flat adapter", () => {
    const editor = textarea("alpha", 0)
    expect(adapterFor(editor)).toBeInstanceOf(FlatAdapter)
})

test("resolving an adapter reports the model once per element", () => {
    const editor = textarea("alpha", 0)
    const reporter = jest.fn()
    setAdapterReporter(reporter)
    try {
        const first = adapterFor(editor)
        expect(adapterFor(editor)).toBe(first)
    } finally {
        setAdapterReporter(null)
    }
    expect(reporter).toHaveBeenCalledTimes(1)
    expect(reporter).toHaveBeenCalledWith(
        editor,
        expect.objectContaining({ id: "flat", kind: "flat" }),
    )
})

test("CM5 resolution reports the CM5 model to the adapter reporter", () => {
    const fake = makeFakeCM5()
    fake.reset("alpha")
    const reporter = jest.fn()
    setAdapterReporter(reporter)
    try {
        expect(adapterFor(fake.input)).toBeInstanceOf(CM5Adapter)
    } finally {
        setAdapterReporter(null)
    }
    expect(reporter).toHaveBeenCalledTimes(1)
    expect(reporter.mock.calls[0][1].id).toBe("cm5")
})

test("a key-only text input reports why it declined", () => {
    const frame = document.createElement("iframe")
    frame.className = "docs-texteventtarget-iframe"
    document.body.append(frame)
    const doc = frame.contentDocument!
    doc.body.innerHTML = '<textarea id="mirror">alpha</textarea>'
    const mirror = doc.getElementById("mirror") as HTMLTextAreaElement
    const reporter = jest.fn()
    setResolutionReporter(reporter)
    try {
        expect(adapterFor(mirror)).toBeNull()
    } finally {
        setResolutionReporter(null)
    }
    expect(reporter).toHaveBeenCalledWith(
        mirror,
        "key-only text input has no document model",
    )
})

test("a readable contenteditable resolves to the rich adapter", () => {
    document.body.innerHTML = '<div contenteditable="true" id="editor"><p>one</p></div>'
    const editor = document.getElementById("editor")!
    caretAt(editor.querySelector("p").firstChild, 0)

    expect(adapterFor(editor)).toBeInstanceOf(RichAdapter)
})

test("Docs' contenteditable event target resolves to the rich adapter", () => {
    const frame = document.createElement("iframe")
    frame.className = "docs-texteventtarget-iframe"
    document.body.append(frame)
    const doc = frame.contentDocument!
    doc.body.innerHTML =
        '<div contenteditable="true" id="mirror"><p>alpha</p></div>'
    const mirror = doc.getElementById("mirror")!
    Object.defineProperty(mirror, "isContentEditable", { value: true })
    const range = doc.createRange()
    range.setStart(mirror.querySelector("p").firstChild, 0)
    range.collapse(true)
    const selection = doc.getSelection()!
    selection.removeAllRanges()
    selection.addRange(range)

    expect(adapterFor(mirror)).toBeInstanceOf(RichAdapter)
})

test("an Ace editor without a page handle reports why it declined", () => {
    document.body.innerHTML =
        '<div class="ace_editor"><textarea id="ace"></textarea></div>'
    const element = document.getElementById("ace") as HTMLElement
    const reporter = jest.fn()
    setResolutionReporter(reporter)
    try {
        expect(adapterFor(element)).toBeNull()
    } finally {
        setResolutionReporter(null)
    }
    expect(reporter).toHaveBeenCalledWith(
        element,
        "page object has no matching env.editor",
    )
})

test("a CodeMirror 5 textarea resolves to the CM5 adapter", () => {
    const fake = makeFakeCM5()
    fake.reset("alpha")
    expect(adapterFor(fake.input)).toBeInstanceOf(CM5Adapter)
})

test("a contenteditable CodeMirror 5 input resolves to the CM5 adapter", () => {
    const fake = makeFakeCM5("contenteditable")
    fake.reset("alpha")
    expect(adapterFor(fake.input)).toBeInstanceOf(CM5Adapter)
})

test("a CodeMirror 5 wrapper without an instance declines instead of flat-editing", () => {
    const fake = makeFakeCM5()
    fake.reset("alpha")
    fake.expose(false)
    const reporter = jest.fn()
    setResolutionReporter(reporter)
    try {
        expect(adapterFor(fake.input)).toBeNull()
    } finally {
        setResolutionReporter(null)
    }
    expect(reporter).toHaveBeenCalledWith(
        fake.input,
        "CodeMirror 5 instance not reachable",
    )
})

test("a key-only text input declines instead of flat-editing the window", () => {
    const frame = document.createElement("iframe")
    frame.className = "docs-texteventtarget-iframe"
    document.body.append(frame)
    const doc = frame.contentDocument!
    doc.body.innerHTML = '<textarea id="mirror">alpha</textarea>'
    const mirror = doc.getElementById("mirror") as HTMLTextAreaElement
    mirror.value = "alpha"
    mirror.setSelectionRange(0, 0)
    forgetAdapter(mirror)

    expect(adapterFor(mirror)).toBeNull()
})
