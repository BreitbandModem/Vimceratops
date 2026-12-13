/// <reference types="jest" />
/**
 * The native-key lane helper. It owns the key-only decision and the
 * applyToElem retyping; commands only provide the operation.
 */
import { keyOnlyInput } from "../src/vim/native_lane"
import { textarea } from "./test_helpers"

describe("native lane", () => {
    afterEach(() => {
        document.body.innerHTML = ""
    })

    test("leaves a normal editor to its surface path", () => {
        const editor = textarea("alpha", 0)
        const calls: string[] = []
        const result = keyOnlyInput(editor, input => {
            calls.push(input.value)
            return input.value
        })

        expect(result).toEqual({ handled: false })
        expect(calls).toEqual([])
    })

    test("runs the fallback for a key-only mirror", () => {
        const frame = document.createElement("iframe")
        frame.className = "docs-texteventtarget-iframe"
        document.body.append(frame)
        const doc = frame.contentDocument as Document
        doc.body.innerHTML = '<input id="mirror" value="alpha">'
        const mirror = doc.getElementById("mirror") as HTMLInputElement

        const result = keyOnlyInput(mirror, input => input.value)

        expect(result).toEqual({ handled: true, value: "alpha" })
    })

    test("keeps a key-only fallback failure explicit", () => {
        const frame = document.createElement("iframe")
        frame.className = "docs-texteventtarget-iframe"
        document.body.append(frame)
        const doc = frame.contentDocument as Document
        doc.body.innerHTML = '<input id="mirror" value="">'
        const mirror = doc.getElementById("mirror") as HTMLInputElement

        const result = keyOnlyInput(mirror, () => false)

        expect(result).toEqual({ handled: true, value: false })
    })
})
