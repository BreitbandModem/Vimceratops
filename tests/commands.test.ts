import { vimCommandMeta, vimCommands } from "../src/vim/commands"
import { normalMaps } from "../src/keymaps"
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

test("W and B are big-word motions in every mode", () => {
    expect(normalMaps.W).toBe("vim.motion big_word")
    expect(normalMaps.B).toBe("vim.motion backward_big_word")
    expect(editorVisualMaps.W).toBe("vim.visual_motion big_word")
    expect(editorVisualMaps.B).toBe("vim.visual_motion backward_big_word")
    expect(editorOperatorMaps.W).toBe("vim.operator_apply big_word")
    expect(editorOperatorMaps.B).toBe("vim.operator_apply backward_big_word")
})
