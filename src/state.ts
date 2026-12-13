/** Guest state for the standalone Vim editor.
 *
 * The engine modules in `vim/` were extracted from Tridactyl's opt-in POC.
 * They only need a mode name and an editor element; this file replaces
 * Tridactyl's content state. It also owns every transient that used to live
 * in the command modules (the pending operator, the one-character capture,
 * the last find and search, and the count/pending key sequence), so mode and
 * pending state have one owner and one invalidation point.
 */

export type Mode =
    | "insert"
    | "normal"
    | "visual"
    | "visualline"
    | "operator"
    | "char"

/** The engine's metadata still speaks in terms of ModeName. */
export type ModeName = Mode

export interface Register {
    text: string
    linewise: boolean
}

/** A d/c/y waiting for its motion. Only one editor can be operator-pending at
 * a time: the mode is global per frame, so one pending operator is enough. */
export interface PendingOperator {
    element: HTMLElement
    operator: "d" | "c" | "y"
    /** The count typed before the operator (2dd); operator_apply multiplies
     * it with the count typed after it (d2d). */
    count: number
}

export interface LastFind {
    char: string
    kind: "f" | "t" | "F" | "T"
}

export interface VimState {
    mode: Mode
    /** Pending keys and count, for the badge suffix. */
    suffix: string
    register: Register | null
    /** The editor the current key sequence is aimed at. Set from the event
     * target so Notion's odd activeElement does not lose it. */
    editor: HTMLElement | null
    /** Digits typed before a command, as a string. The parser caps at 1000. */
    count: string
    /** An incomplete key sequence: a prefix of a multi-key mapping. */
    pendingKeys: string[]
    operator: PendingOperator | null
    /** The one-key capture armed by f/t/F/T/r. */
    charCapture: "f" | "t" | "F" | "T" | "r" | null
    /** The last f/t/F/T per frame, for ; and ,. Vim keeps this per buffer. */
    lastFind: LastFind | null
    /** The last literal search, for n and N. Only prompting commands write
     * it; repeat commands never rewrite the remembered direction. */
    search: { query: string; backward: boolean } | null
}

export const state: VimState = {
    mode: "insert",
    suffix: "",
    register: null,
    editor: null,
    count: "",
    pendingKeys: [],
    operator: null,
    charCapture: null,
    lastFind: null,
    search: null,
}
