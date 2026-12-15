/** Default keymaps for the guest.
 *
 * The normal-mode map is the opt-in `contrib/vim-edit.rc` from the POC,
 * translated to the guest's modes. Visual, visual-line and operator maps
 * come from the extracted `vim/modes.ts` and use the same engine commands.
 */

import { buildKeymap, Keymap } from "./keymap"
import { DISCOVERY_CONTEXTS } from "./host"
import { onSettingsChanged, settings } from "./settings"
import {
    editorOperatorMaps,
    editorVisualLineMaps,
    editorVisualMaps,
} from "./vim/modes"
import { Mode } from "./state"

/** Guest contexts whose keys can be extended by Tridactyl's external binding
 * maps. Operator and char are transient and stay guest-only for now. The
 * reserved host-protocol context is not part of discovery. */
export type ExternalContext = (typeof DISCOVERY_CONTEXTS)[number]
const EXTERNAL_CONTEXTS: ExternalContext[] = [...DISCOVERY_CONTEXTS]

/** Canonical keys fetched from Tridactyl, per guest mode. Kept separate from
 * user overrides so a deactivate/re-activate can clear and refetch them
 * without touching the user's maps. */
let externalBindings: Partial<Record<ExternalContext, string[]>> = {}

/** Merge the external keys into a built mode map. They come last so a
 * Tridactyl binding overrides an exact guest binding; prefixes participate in
 * the normal matcher either way. */
function withExternalBindings(
    mode: Mode,
    maps: Record<string, string>,
): Record<string, string> {
    const keys = externalBindings[mode as ExternalContext]
    if (!keys?.length) return maps
    const merged = { ...maps }
    for (const key of keys)
        merged[key] = `tridactyl.runbinding ${mode} ${key}`
    return merged
}

/** Replace the external binding cache and rebuild the affected maps. Passing
 * an empty object removes every synthetic entry. */
export function setExternalBindings(
    bindings: Partial<Record<Mode, string[]>> = {},
): void {
    externalBindings = {}
    for (const context of EXTERNAL_CONTEXTS) {
        const keys = bindings[context]
        if (!Array.isArray(keys)) continue
        // Canonical host keys never contain whitespace; reject anything that
        // could split the synthetic command string.
        const valid = keys.filter(
            (key): key is string =>
                typeof key === "string" && !!key && !/\s/.test(key),
        )
        if (valid.length) externalBindings[context] = valid
    }
    buildModeKeymaps()
}

export const normalMaps: Record<string, string> = {
    // Entering text. There is no block caret, so `a` must not step over the
    // next character: the jump would look like a glitch.
    i: "mode insert",
    a: "mode insert",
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
    W: "vim.motion big_word",
    B: "vim.motion backward_big_word",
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
    gn: "vim.search_match_forward",
    gN: "vim.search_match_backward",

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
        withExternalBindings(
            "normal",
            withOverrides(normalMaps, settings.keymaps.normal),
        ),
    )
    modeKeymaps.visual = buildKeymap(
        withExternalBindings(
            "visual",
            withOverrides(editorVisualMaps, settings.keymaps.visual),
        ),
    )
    modeKeymaps.visualline = buildKeymap(
        withExternalBindings(
            "visualline",
            withOverrides(editorVisualLineMaps, settings.keymaps.visualline),
        ),
    )
    modeKeymaps.operator = buildKeymap(
        withOverrides(editorOperatorMaps, settings.keymaps.operator),
    )
}

export const modeKeymaps: Partial<Record<Mode, Keymap>> = {
    normal: buildKeymap(withExternalBindings("normal", normalMaps)),
    visual: buildKeymap(withExternalBindings("visual", editorVisualMaps)),
    visualline: buildKeymap(
        withExternalBindings("visualline", editorVisualLineMaps),
    ),
    operator: buildKeymap(editorOperatorMaps),
}

/** Insert-mode maps are empty in production; the test compatibility layer
 * uses them to bind F8 to "mode input" the way the Tridactyl suite does. */
export let insertMaps: Record<string, string> = {}
export let insertKeymap = buildKeymap(insertMaps)

const defaultNormalMaps = { ...normalMaps }

export function rebuildNormalKeymap(): void {
    modeKeymaps.normal = buildKeymap(
        withExternalBindings(
            "normal",
            withOverrides(normalMaps, settings.keymaps.normal),
        ),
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
