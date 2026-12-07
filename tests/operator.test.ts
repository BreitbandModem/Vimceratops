import {
    applyOperatorSelection,
    cancelOperator,
    operator_apply,
    pendingOperator,
    startOperator,
} from "../src/vim/operator"
import {
    installContentEditable,
    installExecCommand,
    installSelectionModify,
    removeContentEditable,
    removeExecCommand,
    removeSelectionModify,
    textarea,
} from "./test_helpers"

afterEach(() => {
    cancelOperator()
    removeExecCommand()
    removeContentEditable()
    removeSelectionModify()
    document.body.innerHTML = ""
})

test("operator state is single and scoped to the pending element", () => {
    const first = document.createElement("div")
    const second = document.createElement("div")
    document.body.append(first, second)

    startOperator(first, "d")
    expect(pendingOperator(first)).toBe("d")

    // Looking up another editor discards the stale pending operator.
    expect(pendingOperator(second)).toBeNull()
    expect(pendingOperator(first)).toBeNull()

    startOperator(first, "c")
    cancelOperator()
    expect(pendingOperator(first)).toBeNull()
})

test("operator state for a removed editor is discarded", () => {
    const detached = document.createElement("div")
    startOperator(detached, "y")
    expect(pendingOperator(detached)).toBeNull()
})

describe("operator outcomes", () => {
    beforeEach(() => {
        installExecCommand()
        installContentEditable()
        installSelectionModify()
    })

    test("delete reports the removed selection as a charwise register", () => {
        const editor = textarea("abcdef", 1, 4)
        const outcome = applyOperatorSelection(editor, "d", () => {})
        expect(outcome).toMatchObject({
            operator: "d",
            text: "bcd",
            linewise: false,
        })
        expect(editor.value).toBe("aef")
    })

    test("change reports the removed selection as a charwise register", () => {
        const editor = textarea("abcdef", 1, 4)
        const outcome = applyOperatorSelection(editor, "c", () => {})
        expect(outcome).toMatchObject({
            operator: "c",
            text: "bcd",
            linewise: false,
        })
        expect(editor.value).toBe("aef")
    })

    test("yank reports the selection as a charwise register", () => {
        const editor = textarea("abcdef", 1, 4)
        const outcome = applyOperatorSelection(editor, "y", () => {
            editor.setSelectionRange(1, 1)
        })
        expect(outcome).toMatchObject({
            operator: "y",
            text: "bcd",
            linewise: false,
        })
        expect(editor.value).toBe("abcdef")
    })

    test("dd reports the whole line linewise", () => {
        const editor = textarea("one\ntwo\nthree", 5)
        startOperator(editor, "d")
        expect(operator_apply(editor, "line")).toMatchObject({
            operator: "d",
            text: "two\n",
            linewise: true,
        })
        expect(editor.value).toBe("one\nthree")
    })

    test("cc reports the whole line linewise", () => {
        const editor = textarea("one\ntwo\nthree", 5)
        startOperator(editor, "c")
        expect(operator_apply(editor, "line")).toMatchObject({
            operator: "c",
            text: "two\n",
            linewise: true,
        })
        expect(editor.value).toBe("one\n\nthree")
    })

    test("diw reports the deleted word", () => {
        const editor = textarea("foo bar", 1)
        startOperator(editor, "d")
        expect(operator_apply(editor, "inside_word")).toMatchObject({
            operator: "d",
            text: "foo",
            linewise: false,
        })
        expect(editor.value).toBe(" bar")
    })
})
