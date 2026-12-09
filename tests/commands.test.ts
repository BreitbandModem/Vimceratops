import { vimCommandMeta, vimCommands } from "../src/vim/commands"
import { modeKeymaps, normalMaps } from "../src/keymaps"
import { matchKeymap } from "../src/keymap"
import {
    editorOperatorMaps,
    editorVisualLineMaps,
    editorVisualMaps,
} from "../src/vim/modes"

function commandNames(source: string): string[] {
    return [...source.matchAll(/\bvim\.([A-Za-z0-9_]+)/g)]
        .map(match => match[1])
}

test("every Vim command used by the keymaps exists", () => {
    const maps = JSON.stringify([
        normalMaps,
        editorVisualMaps,
        editorVisualLineMaps,
        editorOperatorMaps,
    ])
    const commands = new Set(commandNames(maps))
    expect(commands.size).toBeGreaterThan(0)
    for (const command of commands)
        expect(typeof (vimCommands as Record<string, unknown>)[command])
            .toBe("function")
})

test("every command with metadata exists in the Vim surface", () => {
    for (const command of Object.keys(vimCommandMeta))
        expect(typeof (vimCommands as Record<string, unknown>)[command])
            .toBe("function")
})

test("f starts a host hint in both visual modes", () => {
    expect(matchKeymap(modeKeymaps.visual!, ["f"]).command).toBe(
        "tridactyl.hint",
    )
    expect(matchKeymap(modeKeymaps.visualline!, ["f"]).command).toBe(
        "tridactyl.hint",
    )
})
