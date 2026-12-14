/// <reference types="jest" />
/** Debug logging helpers: the debug setting gates verbose output, errors are
 * always logged, and element descriptions stay short and stable. */
import { describeElement, error, log, warn } from "../src/shell/log"
import { settings } from "../src/settings"

let previousDebug: boolean

beforeEach(() => {
    previousDebug = settings.debug
    settings.debug = false
})

afterEach(() => {
    settings.debug = previousDebug
    jest.restoreAllMocks()
})

test("log and warn honor the debug setting while error always logs", () => {
    const info = jest.spyOn(console, "info").mockImplementation(() => undefined)
    const warning = jest.spyOn(console, "warn").mockImplementation(() => undefined)
    const failure = jest.spyOn(console, "error").mockImplementation(() => undefined)

    log("hidden")
    warn("hidden too")
    error("always visible")
    expect(info).not.toHaveBeenCalled()
    expect(warning).not.toHaveBeenCalled()
    expect(failure).toHaveBeenCalledWith(
        "[vimceratops]",
        "always visible",
    )

    settings.debug = true
    log("hello", 1)
    warn("careful")
    expect(info).toHaveBeenCalledWith("[vimceratops]", "hello", 1)
    expect(warning).toHaveBeenCalledWith("[vimceratops]", "careful")
})

test("describeElement summarizes tag, id, classes and aria-label", () => {
    const editor = document.createElement("textarea")
    editor.id = "html-editor"
    editor.className = "cm-input extra"
    editor.setAttribute("aria-label", "HTML Code Editor")
    expect(describeElement(editor)).toBe(
        '<textarea#html-editor.cm-input.extra> [aria-label="HTML Code Editor"]',
    )

    const plain = document.createElement("div")
    expect(describeElement(plain)).toBe("<div>")
    expect(describeElement(null)).toBe("(none)")
})
