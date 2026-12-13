/**
 * The pure key parser.
 *
 * It turns a trusted key, the current mode/count/pending sequence and the
 * mode keymaps into one action. It owns no DOM, no event, no timer and no
 * side effect, so the whole Vim input grammar is unit-testable without a
 * browser. `content.ts` applies the returned state and performs the action.
 */
import { isModifierKey, isPrintableKey, Key, tokenFor } from "../keys"
import { Keymap, matchKeymap } from "../keymap"
import type { Mode } from "../state"
import { isEditorBlockableKey } from "../vim/modes"

export interface ParserState {
    mode: Mode
    count: string
    pendingKeys: string[]
}

export interface ParserSettings {
    /** Swallow unmapped editing keys in normal mode. */
    blockUnmapped: boolean
    /** Second Escape in normal mode releases the editor. */
    escapeReleases: boolean
    /** The key that leaves insert mode, as a canonical token. */
    insertEscapeKey: string
}

export interface ParserMaps {
    modeMaps: Partial<Record<Mode, Keymap>>
    insertMap: Keymap
}

export type ParseAction =
    /** The key belongs to the page. */
    | { type: "pass" }
    /** Swallow the key; it had no command. */
    | { type: "swallow" }
    /** A count digit was accepted; the badge shows `suffix`. */
    | { type: "count" }
    /** A map prefix was accepted; the badge shows `suffix`. */
    | { type: "pending" }
    | { type: "dispatch"; command: string; count: number }
    /** Insert mode's escape key: enter normal mode. */
    | { type: "insert-escape" }
    /** Plain Enter in insert mode: the caller may promote a soft line. */
    | { type: "insert-enter" }
    /** Second Escape in normal mode: release the keyboard. */
    | { type: "release" }
    /** Escape with a pending count/sequence: drop it. */
    | { type: "reset" }
    | { type: "char"; code: number }
    | { type: "char-cancel" }
    | { type: "operator-cancel" }

export interface ParseResult {
    next: ParserState
    action: ParseAction
    /** Whether the caller should preventDefault/stopPropagation. */
    swallow: boolean
    /** The badge suffix after the key. */
    suffix: string
}

const COUNT_MODES: ReadonlySet<Mode> = new Set([
    "normal",
    "visual",
    "visualline",
    "operator",
])

function cleared(state: ParserState): ParserState {
    return { mode: state.mode, count: "", pendingKeys: [] }
}

function isEscape(key: Key): boolean {
    return key.key === "Escape" || (!!key.ctrlKey && key.key === "[")
}

function takeCount(count: string): number {
    return Math.min(Number(count) || 1, 1000)
}

function result(
    state: ParserState,
    action: ParseAction,
    swallow: boolean,
    suffix: string,
): ParseResult {
    return { next: state, action, swallow, suffix }
}

function pass(state: ParserState): ParseResult {
    return result(state, { type: "pass" }, false, state.pendingKeys.join(""))
}

function insertMode(
    state: ParserState,
    key: Key,
    token: string,
    settings: ParserSettings,
    maps: ParserMaps,
): ParseResult {
    if (token === settings.insertEscapeKey || token === "<C-[>")
        return result(cleared(state), { type: "insert-escape" }, true, "")

    const match = matchKeymap(maps.insertMap, [token])
    if (match.command)
        return result(
            cleared(state),
            { type: "dispatch", command: match.command, count: 1 },
            true,
            "",
        )

    // An empty soft line is provisional: Enter may promote it to a block
    // boundary instead of leaving a blank line behind. The caller decides
    // whether this editor has such a line and only then swallows the key.
    if (key.key === "Enter" && !key.shiftKey && !key.ctrlKey)
        return result(cleared(state), { type: "insert-enter" }, false, "")

    return pass(state)
}

function charMode(state: ParserState, key: Key): ParseResult {
    if (key.repeat) return pass(state)
    const next = cleared(state)
    if (isPrintableKey(key)) {
        const code = key.key.codePointAt(0)
        if (code !== undefined)
            return result(next, { type: "char", code }, true, "")
    }
    return result(next, { type: "char-cancel" }, true, "")
}

/** Parse one key in a Vim (non-insert) mode. */
function vimMode(
    state: ParserState,
    key: Key,
    token: string,
    settings: ParserSettings,
    maps: ParserMaps,
): ParseResult {
    if (state.mode === "char") return charMode(state, key)

    if (state.mode === "normal" && isEscape(key)) {
        const next = cleared(state)
        if (state.pendingKeys.length || state.count)
            return result(next, { type: "reset" }, true, "")
        if (settings.escapeReleases)
            return result(next, { type: "release" }, true, "")
        return result(next, { type: "swallow" }, true, "")
    }

    if (COUNT_MODES.has(state.mode) && !state.pendingKeys.length) {
        if (!state.count && /^[1-9]$/.test(token)) {
            const next = { ...state, count: token }
            return result(next, { type: "count" }, true, next.count)
        }
        if (state.count && /^[0-9]$/.test(token)) {
            const next = { ...state, count: state.count + token }
            return result(next, { type: "count" }, true, next.count)
        }
    }

    const map = maps.modeMaps[state.mode]
    if (!map) {
        const next = cleared(state)
        return isEditorBlockableKey(key)
            ? result(next, { type: "swallow" }, true, "")
            : pass(next)
    }

    const sequence = state.pendingKeys.concat(token)
    const match = matchKeymap(map, sequence)
    if (match.command)
        return result(
            cleared(state),
            {
                type: "dispatch",
                command: match.command,
                count: takeCount(state.count),
            },
            true,
            "",
        )
    if (match.prefix) {
        const next = { ...state, pendingKeys: sequence }
        return result(next, { type: "pending" }, true, sequence.join(""))
    }

    const next = cleared(state)
    if (state.mode === "operator") {
        const blockable = isEditorBlockableKey(key)
        return result(
            next,
            { type: "operator-cancel" },
            blockable,
            "",
        )
    }
    if (state.mode === "normal" && !settings.blockUnmapped) return pass(next)
    return isEditorBlockableKey(key)
        ? result(next, { type: "swallow" }, true, "")
        : pass(next)
}

/** Parse a trusted keydown in the guest's current mode. */
export function parseKey(
    state: ParserState,
    key: Key,
    settings: ParserSettings,
    maps: ParserMaps,
): ParseResult {
    if (state.mode === "insert")
        return insertMode(state, key, tokenFor(key), settings, maps)
    if (isModifierKey(key.key)) return pass(state)
    return vimMode(state, key, tokenFor(key), settings, maps)
}
