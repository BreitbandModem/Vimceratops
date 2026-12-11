import { settings, resetSettings } from "../src/settings"
import { state } from "../src/state"
import {
    describeCommand,
    displayToken,
    record,
    render,
    setAction,
    setActive,
} from "../src/keycast"

const overlay = () => document.getElementById("vimceratops-keycast")

afterEach(() => {
    setActive(false)
    resetSettings()
    state.mode = "insert"
    state.editor = null
    overlay()?.remove()
    document.getElementById("vimceratops-keycast-style")?.remove()
})

describe("displayToken", () => {
    test("shortens named keys and spells out chords", () => {
        expect(displayToken("Escape")).toBe("Esc")
        expect(displayToken("ArrowLeft")).toBe("←")
        expect(displayToken(" ")).toBe("␣")
        expect(displayToken("<C-u>")).toBe("Ctrl-u")
        expect(displayToken("<C-[>")).toBe("Ctrl-[")
        expect(displayToken("<S-Tab>")).toBe("Shift-Tab")
        expect(displayToken("j")).toBe("j")
    })
})

describe("describeCommand", () => {
    test("names operators using the pending operator key", () => {
        expect(describeCommand("vim.operator_apply inside_word", ["c", "i", "w"]))
            .toBe("change inside word")
        expect(describeCommand("vim.operator_apply line", ["d", "d"])).toBe(
            "delete line",
        )
        expect(describeCommand("vim.operator_apply w", ["y", "w"])).toBe(
            "yank next word",
        )
    })

    test("labels common edits, motions and visual objects", () => {
        expect(describeCommand("vim.delete_under_caret", ["x"])).toBe(
            "delete character",
        )
        expect(describeCommand("vim.motion document_start", ["g", "g"])).toBe(
            "to document start",
        )
        expect(describeCommand("vim.visual_inside_quotes", ["v", "i", '"'])).toBe(
            "select inside quotes",
        )
        expect(describeCommand("vim.visual_delete", ["d"])).toBe(
            "delete selection",
        )
    })

    test("does not interrupt sequences for modes, prefixes or captures", () => {
        expect(describeCommand("mode visual", ["v"])).toBe("")
        expect(describeCommand("vim.operator_start d", ["d"])).toBe("")
        expect(describeCommand("vim.find", ["f"])).toBe("")
        expect(describeCommand("vim.replace", ["r"])).toBe("")
        expect(describeCommand("prompt_search forward", ["/"])).toBe(
            "search forward",
        )
    })
})

describe("overlay", () => {
    test("shows the key sequence and resolved action", () => {
        settings.keycastEnabled = true
        state.mode = "normal"
        setActive(true)
        record("d")
        record("d")
        setAction("vim.operator_apply line")

        const element = overlay()
        expect(element?.style.display).toBe("flex")
        expect(element?.textContent).toContain("d")
        expect(element?.textContent).toContain("delete line")
        expect(element?.dataset.mode).toBe("normal")
    })

    test("hides in insert mode and when disabled", () => {
        settings.keycastEnabled = true
        state.mode = "normal"
        setActive(true)
        record("x")
        expect(overlay()?.style.display).toBe("flex")

        state.mode = "insert"
        render()
        expect(overlay()?.style.display).toBe("none")

        state.mode = "normal"
        record("x")
        settings.keycastEnabled = false
        render()
        expect(overlay()?.style.display).toBe("none")
    })

    test("lingers when a command finishes by entering insert", () => {
        settings.keycastEnabled = true
        state.mode = "normal"
        setActive(true)
        record("C")
        setAction("composite vim.delete_to_line_end ; mode insert")

        state.mode = "insert"
        render()
        const element = overlay()
        expect(element?.style.display).toBe("flex")
        expect(element?.textContent).toContain("delete to line end")
        // The accent stays on the mode the sequence started in.
        expect(element?.dataset.mode).toBe("normal")
    })
})
