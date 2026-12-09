/** External binding merge, precedence and prefix matching. */

import { matchKeymap } from "../src/keymap"
import { modeKeymaps, setExternalBindings } from "../src/keymaps"
import { applyStored, resetSettings } from "../src/settings"

afterEach(() => {
    resetSettings()
    setExternalBindings({})
})

test("external keys are appended as tridactyl.runbinding commands", () => {
    setExternalBindings({
        normal: ["gs"],
        visual: ["f"],
        visualline: ["<C-a>"],
    })

    expect(matchKeymap(modeKeymaps.normal!, ["g", "s"]).command).toBe(
        "tridactyl.runbinding normal gs",
    )
    expect(matchKeymap(modeKeymaps.visual!, ["f"]).command).toBe(
        "tridactyl.runbinding visual f",
    )
    expect(matchKeymap(modeKeymaps.visualline!, ["<C-a>"]).command).toBe(
        "tridactyl.runbinding visualline <C-a>",
    )
})

test("external exact bindings override user exact bindings", () => {
    applyStored({ keymaps: { normal: { gs: "vim.forward_word" } } })
    expect(matchKeymap(modeKeymaps.normal!, ["g", "s"]).command).toBe(
        "vim.forward_word",
    )

    setExternalBindings({ normal: ["gs"] })
    expect(matchKeymap(modeKeymaps.normal!, ["g", "s"]).command).toBe(
        "tridactyl.runbinding normal gs",
    )
})

test("external keys reset with an empty binding set", () => {
    setExternalBindings({ normal: ["qz"] })
    expect(matchKeymap(modeKeymaps.normal!, ["q"]).prefix).toBe(true)

    setExternalBindings({})
    expect(matchKeymap(modeKeymaps.normal!, ["q"])).toEqual({
        command: undefined,
        prefix: false,
    })
})

test("external prefixes participate in the normal matcher", () => {
    setExternalBindings({ normal: ["qz"] })
    expect(matchKeymap(modeKeymaps.normal!, ["q"])).toEqual({
        command: undefined,
        prefix: true,
    })
    expect(matchKeymap(modeKeymaps.normal!, ["q", "z"]).command).toBe(
        "tridactyl.runbinding normal qz",
    )
})

test("normal-mode find-char survives a visual-only external binding", () => {
    setExternalBindings({ visual: ["f"] })
    expect(matchKeymap(modeKeymaps.normal!, ["f"]).command).toBe("vim.find")
    expect(matchKeymap(modeKeymaps.visual!, ["f"]).command).toBe(
        "tridactyl.runbinding visual f",
    )
})

test("normal-mode i and a enter insert at the same caret", () => {
    expect(matchKeymap(modeKeymaps.normal!, ["i"]).command).toBe("mode insert")
    expect(matchKeymap(modeKeymaps.normal!, ["a"]).command).toBe(
        matchKeymap(modeKeymaps.normal!, ["i"]).command,
    )
})

test("invalid external keys cannot split the synthetic command", () => {
    setExternalBindings({ normal: ["a b", "", "gs"] })
    expect(matchKeymap(modeKeymaps.normal!, ["a", "b"]).command).toBeUndefined()
    expect(matchKeymap(modeKeymaps.normal!, ["g", "s"]).command).toBe(
        "tridactyl.runbinding normal gs",
    )
})


