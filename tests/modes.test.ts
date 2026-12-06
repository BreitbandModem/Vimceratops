import { MinimalKey } from "../src/keys"
import { isEditorBlockableKey, isEditorKeyDown } from "../src/vim/modes"

test("bare modifiers and keyups are not operator input", () => {
    expect(isEditorKeyDown(new MinimalKey("Shift"))).toBe(false)
    expect(isEditorKeyDown(new MinimalKey("Control"))).toBe(false)
    expect(isEditorKeyDown(new MinimalKey("a", { keyup: true }))).toBe(false)
    expect(isEditorKeyDown(new MinimalKey("a"))).toBe(true)
    expect(isEditorKeyDown(new MinimalKey("ArrowDown"))).toBe(true)
})

test("only editing keys are swallowed by the editor modes", () => {
    expect(isEditorBlockableKey(new MinimalKey("a"))).toBe(true)
    expect(isEditorBlockableKey(new MinimalKey(" "))).toBe(true)
    expect(isEditorBlockableKey(new MinimalKey("Backspace"))).toBe(true)
    expect(isEditorBlockableKey(new MinimalKey("Delete"))).toBe(true)
    expect(isEditorBlockableKey(new MinimalKey("Enter"))).toBe(true)
    expect(isEditorBlockableKey(new MinimalKey("ArrowDown"))).toBe(false)
    expect(isEditorBlockableKey(new MinimalKey("Tab"))).toBe(false)
    expect(isEditorBlockableKey(new MinimalKey("a", { ctrlKey: true }))).toBe(false)
})
