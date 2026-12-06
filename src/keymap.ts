/** A small prefix-aware keymap matcher for the guest.
 *
 * Each map is a map-string → command-string entry, using the same command
 * strings as the extracted engine ("vim.next_line", "composite ... ; mode
 * insert"). The matcher only resolves key sequences; the router executes
 * the result.
 */

import { tokenizeMapKey } from "./keys"

export interface KeymapEntry {
    keys: string[]
    command: string
}

export interface Keymap {
    entries: KeymapEntry[]
}

export function buildKeymap(maps: Record<string, string>): Keymap {
    return {
        entries: Object.entries(maps).map(([mapstr, command]) => ({
            keys: tokenizeMapKey(mapstr),
            command,
        })),
    }
}

export interface MatchResult {
    /** A complete map matched. */
    command?: string
    /** The sequence is a prefix of a longer map; wait for more keys. */
    prefix: boolean
}

export function matchKeymap(map: Keymap, sequence: string[]): MatchResult {
    let exact: string | undefined
    let prefix = false
    for (const entry of map.entries) {
        if (entry.keys.length === sequence.length) {
            if (entry.keys.every((key, index) => key === sequence[index]))
                exact = entry.command
        } else if (
            entry.keys.length > sequence.length &&
            sequence.every((key, index) => key === entry.keys[index])
        ) {
            prefix = true
        }
    }
    return { command: exact, prefix }
}
