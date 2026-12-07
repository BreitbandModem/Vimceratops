import { editorTarget, isEditableElement, noteEditor } from "../src/target"
import { state } from "../src/state"
import { applyStored, resetSettings } from "../src/settings"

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
    resetSettings()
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

    test("the opt-in includes password and payment fields", () => {
        applyStored({ includeSensitiveFields: true })
        expect(
            isEditableElement(input({ type: "password", name: "password" })),
        ).toBe(true)
        expect(
            isEditableElement(
                input({ type: "text", autocomplete: "cc-number" }),
            ),
        ).toBe(true)
        expect(
            isEditableElement(input({ type: "text", name: "card_number" })),
        ).toBe(true)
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

    test("pointer and focus targets do not fall back to the selection", () => {
        const rich = document.createElement("div")
        rich.setAttribute("contenteditable", "true")
        rich.textContent = "hello"
        const link = document.createElement("a")
        link.href = "#elsewhere"
        link.textContent = "elsewhere"
        document.body.append(rich, link)

        const range = document.createRange()
        range.selectNodeContents(rich)
        range.collapse(true)
        document.getSelection()?.addRange(range)

        // Key events keep the fallback (Notion's wrapper needs it)...
        expect(editorTarget(link)).toBe(rich)
        // ...but a click/focus on the page must not resolve to the old field.
        expect(editorTarget(link, { selection: false })).toBeNull()
        expect(editorTarget(rich, { selection: false })).toBe(rich)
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
