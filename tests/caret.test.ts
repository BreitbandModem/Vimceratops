import { inputCaret, inputSelectionEnds } from "../src/vim/caret"

test("inputCaret and inputSelectionEnds follow the selection direction", () => {
    const input = document.createElement("input")
    input.value = "abcd"

    input.setSelectionRange(1, 3, "backward")
    expect(inputCaret(input)).toBe(1)
    expect(inputSelectionEnds(input)).toEqual({ anchor: 3, focus: 1 })

    input.setSelectionRange(1, 3, "forward")
    expect(inputCaret(input)).toBe(3)
    expect(inputSelectionEnds(input)).toEqual({ anchor: 1, focus: 3 })
})
