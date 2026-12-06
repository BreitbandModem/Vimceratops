/** Guest state for the standalone Vim editor.
 *
 * The engine modules in `vim/` were extracted from Tridactyl's opt-in POC.
 * They only need a mode name and an editor element; this file replaces
 * Tridactyl's content state.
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

export const state: {
    mode: Mode
    suffix: string
    register: Register | null
    /** The editor the current key sequence is aimed at. Set from the event
     * target so Notion's odd activeElement does not lose it. */
    editor: HTMLElement | null
} = {
    mode: "insert",
    suffix: "",
    register: null,
    editor: null,
}
