import { editorTarget, isEditableElement, noteEditor } from "../src/target"
import { state } from "../src/state"

function input(attributes: Record<string, string> = {}): HTMLInputElement {
    const element = document.createElement("input")
    for (const [name, value] of Object.entries(attributes))
        element.setAttribute(name, value)
    document.body.appendChild(element)
    return element
}

afterEach(() => {
    document.body.innerHTML = ""
    document.getSelection()?.removeAllRanges()
    state.editor = null
})

describe("sensitive fields", () => {
    test("password inputs are not editable", () => {
        const field = input({ type: "password", name: "password" })
        expect(isEditableElement(field)).toBe(false)
        expect(editorTarget(field)).toBeNull()
        noteEditor(field)
        expect(state.editor).toBeNull()
    })

    test("payment autocomplete tokens are not editable", () => {
        expect(
            isEditableElement(input({ type: "text", autocomplete: "cc-number" })),
        ).toBe(false)
        expect(
            isEditableElement(
                input({ type: "text", autocomplete: "current-password" }),
            ),
        ).toBe(false)
        expect(
            isEditableElement(
                input({ type: "text", autocomplete: "new-password" }),
            ),
        ).toBe(false)
    })

    test("payment field names and ids are not editable", () => {
        for (const attributes of [
            { type: "text", name: "card_number" },
            { type: "text", id: "cvv" },
            { type: "text", name: "security-code" },
            { type: "text", "aria-label": "Credit card number" },
            { type: "text", name: "expiry" },
        ])
            expect(isEditableElement(input(attributes))).toBe(false)
    })

    test("ordinary text fields remain editable", () => {
        const field = input({ type: "text", name: "title" })
        expect(isEditableElement(field)).toBe(true)
        expect(editorTarget(field)).toBe(field)
        noteEditor(field)
        expect(state.editor).toBe(field)
    })

    test("textareas and contenteditables remain editable", () => {
        const area = document.createElement("textarea")
        const rich = document.createElement("div")
        rich.setAttribute("contenteditable", "true")
        document.body.append(area, rich)
        expect(isEditableElement(area)).toBe(true)
        expect(isEditableElement(rich)).toBe(true)
        expect(editorTarget(area)).toBe(area)
        expect(editorTarget(rich)).toBe(rich)
    })

    test("other input types are still excluded as before", () => {
        expect(isEditableElement(input({ type: "checkbox" }))).toBe(false)
        expect(isEditableElement(input({ type: "hidden" }))).toBe(false)
        expect(isEditableElement(input({ type: "text", disabled: "" }))).toBe(
            false,
        )
        expect(isEditableElement(input({ type: "text", readonly: "" }))).toBe(
            false,
        )
    })
})
