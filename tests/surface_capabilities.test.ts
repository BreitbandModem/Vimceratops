/// <reference types="jest" />
/**
 * Capability declarations must describe behaviour, not aspiration. These
 * tests pin the two terminal-history drivers and the model driver's profile;
 * the full write conformance still gates the actual edit channels.
 */
import { FlatSurface } from "../src/vim/surface/drivers/flat"
import { domSurfaceFor } from "../src/vim/surface/drivers/dom"
import {
    caretAt,
    installContentEditable,
    rich,
    textarea,
} from "./test_helpers"

describe("surface capabilities", () => {
    afterEach(() => {
        document.body.innerHTML = ""
        jest.restoreAllMocks()
    })

    test("flat declares execCommand history and delegates undo to it", () => {
        const editor = textarea("abc", 0)
        const surface = new FlatSurface(editor)
        const exec = jest.fn(() => true)
        Object.defineProperty(editor.ownerDocument, "execCommand", {
            value: exec,
            configurable: true,
        })

        expect(surface.capabilities).toMatchObject({
            substrate: "flat",
            freshness: "always",
            identity: "none",
            history: "execCommand",
            nativeInput: "element",
        })
        expect(surface.undo()).toBe(true)
        expect(exec).toHaveBeenCalledWith("undo", false)
    })

    test("DOM declares no driver-owned history but still runs the terminal command", () => {
        installContentEditable()
        const editor = rich("<p>abc</p>")
        caretAt(editor.querySelector("p")?.firstChild as Text, 0)
        const surface = domSurfaceFor(editor)
        if (!surface) throw new Error("DOM surface did not resolve")
        const exec = jest.fn(() => true)
        Object.defineProperty(editor.ownerDocument, "execCommand", {
            value: exec,
            configurable: true,
        })

        expect(surface.capabilities).toMatchObject({
            substrate: "dom",
            freshness: "always",
            identity: "none",
            history: "none",
            nativeInput: "element",
        })
        expect(surface.undo()).toBe(true)
        expect(exec).toHaveBeenCalledWith("undo")
    })
})
