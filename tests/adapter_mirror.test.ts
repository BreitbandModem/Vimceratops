/// <reference types="jest" />
/**
 * The Docs mirror adapter against the shared conformance suite.
 *
 * The double is a textarea plus a keydown listener that applies the arrows,
 * Home/End and word chords the page would apply. That lets the adapter's
 * native-key motion channel run without Docs itself.
 */
import { MirrorAdapter } from "../src/editor/mirror"
import { lineBounds, lineMoveTarget, vimWordTarget } from "../src/vim/text"
import { lineStarts, offsetAt, pointAt } from "../src/editor/textdoc"
import { runAdapterConformance } from "./adapter_conformance"
import {
    installExecCommand,
    removeExecCommand,
    textarea,
} from "./test_helpers"

beforeEach(() => {
    installExecCommand()
})

afterEach(() => {
    removeExecCommand()
    document.body.innerHTML = ""
})

/** Apply the subset of native editing keys Docs' accessibility surface has. */
function simulatePageKeys(element: HTMLTextAreaElement): void {
    element.addEventListener("keydown", event => {
        const value = element.value
        const start = element.selectionStart ?? 0
        const end = element.selectionEnd ?? 0
        const backward = element.selectionDirection === "backward"
        const focus = backward ? start : end
        const anchor = backward ? end : start
        let next: number | null = null
        switch (event.key) {
            case "ArrowLeft":
                next = event.ctrlKey
                    ? vimWordTarget(value, focus, "backward")
                    : Math.max(0, focus - 1)
                break
            case "ArrowRight":
                next = event.ctrlKey
                    ? vimWordTarget(value, focus, "forward")
                    : Math.min(value.length, focus + 1)
                break
            case "ArrowUp":
                next = lineMoveTarget(value, focus, -1)
                break
            case "ArrowDown":
                next = lineMoveTarget(value, focus, 1)
                break
            case "Home":
                next = event.ctrlKey ? 0 : lineBounds(value, focus)[0]
                break
            case "End":
                next = event.ctrlKey ? value.length : lineBounds(value, focus)[1]
                break
            case "PageUp":
                next = lineMoveTarget(value, focus, -10)
                break
            case "PageDown":
                next = lineMoveTarget(value, focus, 10)
                break
            default:
                return
        }
        event.preventDefault()
        if (event.shiftKey) {
            element.setSelectionRange(
                Math.min(anchor, next),
                Math.max(anchor, next),
                next < anchor ? "backward" : "forward",
            )
        } else {
            element.setSelectionRange(next, next)
        }
    })
}

runAdapterConformance({
    name: "MirrorAdapter",
    capabilities: {
        multiline: true,
        linewise: true,
        search: false,
        indent: false,
        softLine: false,
        history: "keys",
    },
    undo: false,
    paragraph: false,
    create(lines, caret, head) {
        const element = textarea(lines.join("\n"), 0, 0)
        simulatePageKeys(element)
        const starts = lineStarts(lines)
        const anchor = offsetAt(lines, starts, caret)
        const focus = offsetAt(lines, starts, head ?? caret)
        element.setSelectionRange(
            Math.min(anchor, focus),
            Math.max(anchor, focus),
            focus < anchor ? "backward" : "forward",
        )
        const adapter = new MirrorAdapter(element)
        return {
            adapter,
            lines: () => element.value.split("\n"),
            caret: () => {
                const current = element.value.split("\n")
                const at = element.selectionStart ?? 0
                const to = element.selectionEnd ?? 0
                const backward = element.selectionDirection === "backward"
                return pointAt(
                    current,
                    lineStarts(current),
                    backward ? at : to,
                )
            },
        }
    },
})
