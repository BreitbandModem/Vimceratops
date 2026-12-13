/// <reference types="jest" />
/**
 * The flat adapter against the shared conformance suite. jsdom needs the
 * `execCommand` shim; the browser tier covers real editing commands.
 */
import { FlatAdapter } from "../src/editor/flat"
import { lineStarts, offsetAt, pointAt } from "../src/editor/textdoc"
import { runAdapterConformance } from "./adapter_conformance"
import {
    installContentEditable,
    installExecCommand,
    removeContentEditable,
    removeExecCommand,
} from "./test_helpers"

beforeEach(() => {
    installExecCommand()
    installContentEditable()
})

afterEach(() => {
    removeExecCommand()
    removeContentEditable()
    document.body.innerHTML = ""
})

function offset(lines: string[], point: { line: number; column: number }): number {
    return offsetAt(lines, lineStarts(lines), point)
}

runAdapterConformance({
    name: "FlatAdapter",
    capabilities: {
        multiline: true,
        linewise: true,
        search: true,
        indent: false,
        softLine: false,
        history: "browser",
    },
    create(lines, caret, head) {
        const element = document.createElement("textarea")
        element.value = lines.join("\n")
        document.body.append(element)
        element.focus()
        const anchor = offset(lines, caret)
        const focus = offset(lines, head ?? caret)
        element.setSelectionRange(
            Math.min(anchor, focus),
            Math.max(anchor, focus),
            focus < anchor ? "backward" : "forward",
        )
        const adapter = new FlatAdapter(element)
        return {
            adapter,
            lines: () => element.value.split("\n"),
            caret: () => {
                const current = element.value.split("\n")
                const starts = lineStarts(current)
                const start = element.selectionStart ?? 0
                const end = element.selectionEnd ?? 0
                const backward = element.selectionDirection === "backward"
                return pointAt(current, starts, backward ? start : end)
            },
        }
    },
})
