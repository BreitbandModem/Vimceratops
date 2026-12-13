/// <reference types="jest" />
/**
 * The rich adapter's read side against the shared conformance suite.
 *
 * jsdom has the block model but no layout or editing commands; the write
 * cases stay skipped until Phase 3.3.
 */
import { RichAdapter } from "../src/editor/rich"
import {
    blockCaret,
    editorLines,
    lineIndexAt,
} from "../src/vim/dom/model"
import { runAdapterConformance } from "./adapter_conformance"
import {
    caretAt,
    installContentEditable,
    installExecCommand,
    installSelectionModify,
    removeContentEditable,
    removeExecCommand,
    removeSelectionModify,
} from "./test_helpers"

beforeEach(() => {
    installContentEditable()
    installExecCommand()
    installSelectionModify()
})

afterEach(() => {
    removeContentEditable()
    removeExecCommand()
    removeSelectionModify()
    document.body.innerHTML = ""
})

function pointPosition(
    editor: HTMLElement,
    point: { line: number; column: number },
): [Node, number] {
    const block = editor.children[point.line] as HTMLElement
    const text = block?.firstChild
    if (text && text.nodeType === Node.TEXT_NODE) {
        return [text, Math.min(point.column, text.textContent.length)]
    }
    return [block ?? editor, 0]
}

runAdapterConformance({
    name: "RichAdapter",
    capabilities: {
        multiline: true,
        linewise: true,
        search: true,
        indent: false,
        softLine: false,
        history: "none",
    },
    paragraphLinewise: false,
    create(lines, caret, head) {
        const editor = document.createElement("div")
        editor.setAttribute("contenteditable", "true")
        for (const line of lines) {
            const block = document.createElement("p")
            if (line) block.textContent = line
            else block.appendChild(document.createElement("br"))
            editor.appendChild(block)
        }
        document.body.appendChild(editor)

        if (head) {
            const [anchorNode, anchorOffset] = pointPosition(editor, caret)
            const [headNode, headOffset] = pointPosition(editor, head)
            document.getSelection().setBaseAndExtent(
                anchorNode,
                anchorOffset,
                headNode,
                headOffset,
            )
        } else {
            const [node, offset] = pointPosition(editor, caret)
            caretAt(node, offset)
        }

        const adapter = new RichAdapter(editor)
        return {
            adapter,
            lines: () => editorLines(editor).map(line => line.text),
            caret: () => {
                const model = blockCaret(editor)
                const current = editorLines(editor)
                if (!model) return { line: 0, column: 0 }
                const index = lineIndexAt(
                    current,
                    model.block,
                    model.textOffset,
                )
                if (index < 0) return { line: 0, column: 0 }
                return {
                    line: index,
                    column: model.textOffset - current[index].start,
                }
            },
        }
    },
})
