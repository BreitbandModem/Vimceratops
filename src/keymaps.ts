/** Default keymaps for the guest.
 *
 * The normal-mode map is the opt-in `contrib/vim-edit.rc` from the POC,
 * translated to the guest's modes. Visual, visual-line and operator maps
 * come from the extracted `vim/modes.ts` and use the same engine commands.
 */

import { buildKeymap, Keymap } from "./keymap"
import { onSettingsChanged, settings } from "./settings"
import {
    editorOperatorMaps,
    editorVisualLineMaps,
    editorVisualMaps,
} from "./vim/modes"
import { Mode } from "./state"

/** Guest-only additions to the engine maps. Tridactyl host hints are a guest
 * feature, not an engine command, so they live here rather than in
 * `vim/modes.ts`. */
const guestVisualExtras: Record<string, string> = {
    f: "tridactyl.hint",
}
const guestVisualMaps: Record<string, string> = {
    ...editorVisualMaps,
    ...guestVisualExtras,
}
const guestVisualLineMaps: Record<string, string> = {
    ...editorVisualLineMaps,
    ...guestVisualExtras,
}

export const normalMaps: Record<string, string> = {
    // Entering text.
    i: "mode insert",
    a: "composite vim.forward_char ; mode insert",
    I: "composite vim.motion line_first_nonblank ; mode insert",
    A: "composite vim.motion line_end ; mode insert",
    o: "vim.open_below",
    O: "vim.open_above",
    C: "composite vim.delete_to_line_end ; mode insert",

    // Caret motions.
    h: "vim.backward_char",
    j: "vim.next_line",
    k: "vim.previous_line",
    l: "vim.forward_char",
    w: "vim.forward_word",
    b: "vim.backward_word",
    e: "vim.motion word_end",
    E: "vim.motion big_word_end",
    ge: "vim.motion backward_word_end",
    gE: "vim.motion backward_big_word_end",
    "0": "vim.motion line_start",
    "^": "vim.motion line_first_nonblank",
    _: "vim.motion line_first_nonblank",
    $: "vim.motion line_end",
    "%": "vim.motion matching_bracket",
    "{": "vim.motion previous_paragraph",
    "}": "vim.motion next_paragraph",
    gg: "vim.motion document_start",
    G: "vim.motion document_end",
    "<C-u>": "vim.motion half_page_up",
    "<C-d>": "vim.motion half_page_down",

    // Character search and replace.
    f: "vim.find",
    t: "vim.till",
    F: "vim.find_backward",
    T: "vim.till_backward",
    ";": "vim.find_repeat",
    ",": "vim.find_repeat_reverse",
    r: "vim.replace",

    // Search. The guest uses a temporary prompt instead of Tridactyl's
    // commandline; p/n/*/# ride the engine's remembered search.
    "/": "prompt_search forward",
    "?": "prompt_search backward",
    n: "vim.search_next",
    N: "vim.search_previous",
    "*": "vim.search_word_forward",
    "#": "vim.search_word_backward",

    // List indent.
    ">>": "vim.indent",
    "<<": "vim.outdent",

    // Operators and edits.
    d: "vim.operator_start d",
    c: "vim.operator_start c",
    y: "vim.operator_start y",
    Y: "vim.yank_to_line_end",
    p: "vim.put_after",
    P: "vim.put_before",
    x: "vim.delete_under_caret",
    D: "vim.delete_to_line_end",

    // Visual modes.
    v: "mode visual",
    V: "vim.visual_line_start",

    // Native editor history.
    u: "vim.undo",
    "<C-r>": "vim.redo",
}

/** Merge a mode's map with the user's overrides. An empty command removes
 * the default mapping. */
function withOverrides(
    base: Record<string, string>,
    overrides: Record<string, string> = {},
): Record<string, string> {
    const merged = { ...base }
    for (const [key, command] of Object.entries(overrides)) {
        if (command) merged[key] = command
        else delete merged[key]
    }
    return merged
}

function buildModeKeymaps(): void {
    modeKeymaps.normal = buildKeymap(
        withOverrides(normalMaps, settings.keymaps.normal),
    )
    modeKeymaps.visual = buildKeymap(
        withOverrides(guestVisualMaps, settings.keymaps.visual),
    )
    modeKeymaps.visualline = buildKeymap(
        withOverrides(guestVisualLineMaps, settings.keymaps.visualline),
    )
    modeKeymaps.operator = buildKeymap(
        withOverrides(editorOperatorMaps, settings.keymaps.operator),
    )
}

export const modeKeymaps: Partial<Record<Mode, Keymap>> = {
    normal: buildKeymap(normalMaps),
    visual: buildKeymap(guestVisualMaps),
    visualline: buildKeymap(guestVisualLineMaps),
    operator: buildKeymap(editorOperatorMaps),
}

/** Insert-mode maps are empty in production; the test compatibility layer
 * uses them to bind F8 to "mode input" the way the Tridactyl suite does. */
export let insertMaps: Record<string, string> = {}
export let insertKeymap = buildKeymap(insertMaps)

const defaultNormalMaps = { ...normalMaps }

export function rebuildNormalKeymap(): void {
    modeKeymaps.normal = buildKeymap(
        withOverrides(normalMaps, settings.keymaps.normal),
    )
}

export function rebuildInsertKeymap(): void {
    insertKeymap = buildKeymap(withOverrides(insertMaps, settings.keymaps.insert))
}

/** Rebuild every map after the user's overrides change. */
export function rebuildKeymaps(): void {
    buildModeKeymaps()
    rebuildInsertKeymap()
}

export function setNormalMap(key: string, command: string): void {
    normalMaps[key] = command
    rebuildNormalKeymap()
}

export function setInsertMap(key: string, command: string): void {
    insertMaps[key] = command
    rebuildInsertKeymap()
}

export function resetKeymaps(): void {
    for (const key of Object.keys(normalMaps)) delete normalMaps[key]
    Object.assign(normalMaps, defaultNormalMaps)
    rebuildKeymaps()
    insertMaps = {}
    rebuildInsertKeymap()
}

onSettingsChanged(rebuildKeymaps)
// Apply any override that was already in memory when this module loaded.
rebuildKeymaps()
