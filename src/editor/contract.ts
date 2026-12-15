/**
 * The editor adapter: the seam between the Vim commands and an editing
 * substrate.
 *
 * The contract is expressed in **Vim operations**, not document offsets. A
 * command moves, selects, deletes, changes or puts; the adapter knows whether
 * that means a `value` splice, a DOM selection plus the page-first cascade,
 * an editor session range, or a native key recipe. No line, block or offset
 * vocabulary crosses this seam.
 *
 * Reads are the selection and the caret's line text; writes return one
 * `EditResult`. `settled` reports a page that commits the edit on a later
 * task (Notion), so the command can await the final caret without caring
 * which substrate it is.
 */

export type AdapterKind = "flat" | "rich" | "model" | "mirror"

export interface Capabilities {
    /** Logical lines beyond the caret's. */
    multiline: boolean
    /** Whole-line selection and structural line edits (dd, V, linewise put). */
    linewise: boolean
    /** Whole-document literal search. A windowed substrate declines. */
    search: boolean
    /** > and < for the selected or caret lines. */
    indent: boolean
    /** Enter may promote an empty soft line to a block boundary. */
    softLine: boolean
    /** Who applies undo/redo. */
    history: "editor" | "browser" | "keys" | "none"
    /** The substrate edits block units (a rich page). A multi-line change
     * cannot keep an insert target across blocks, so visual `c` declines
     * over more than one line. */
    blocks?: boolean
}

/** The motion vocabulary shared by the keymaps and the engine. The names match
 * `vim/text.ts`'s motions, so the pure resolvers read naturally. */
export type Motion =
    | "forward_char"
    | "backward_char"
    | "next_line"
    | "previous_line"
    | "forward_word"
    | "backward_word"
    | "word_end"
    | "big_word_end"
    | "backward_word_end"
    | "backward_big_word_end"
    | "big_word"
    | "backward_big_word"
    | "line_start"
    | "line_first_nonblank"
    | "line_end"
    | "matching_bracket"
    | "previous_paragraph"
    | "next_paragraph"
    | "document_start"
    | "document_end"
    | "half_page_up"
    | "half_page_down"
    | {
          find: string
          kind: "f" | "t" | "F" | "T"
          repeat: boolean
          /** An operator's find includes a different endpoint than a plain
           * motion: f/t end after the found character, F/T before the
           * caret's own character. */
          operator?: boolean
      }

export type TextObject =
    | "word"
    | "big_word"
    | "paragraph"
    | "parens"
    | "brackets"
    | "quotes"
    | "single_quotes"
    | "backticks"
    /** A rich page's `<code>`/`<tt>`/`span.code` element; the delimiters have
     * become the element itself. Line substrates read a literal backtick
     * pair. */
    | "code_span"

export type SelectionShape = "none" | "char" | "line"

export type EditFailureReason = "unsupported" | "rejected" | "stale"

export type EditResult =
    | {
          ok: true
          /** The page applies this edit on a later task. Await it for the
           * final caret and page state. */
          settled?: Promise<void>
          /** For a delete verb, the removed register text: a character
           * range, or whole lines each with their newline. */
          text?: string
      }
    | { ok: false; reason: EditFailureReason }

export interface EditorAdapter {
    readonly id: string
    readonly kind: AdapterKind
    readonly capabilities: Capabilities

    // ------------------------------------------------------------- reads

    /** The selected text, or null when the selection is collapsed. A linewise
     * selection includes one "\n" per selected line. */
    selectionText(): string | null
    selectionShape(): SelectionShape
    /** The caret's logical line, without its break. Hot path. */
    caretLineText(): string

    // ----------------------------------------------------------- motions

    /** Move the caret, or extend the selection from its anchor. False when
     * the motion has no target (Vim aborts the pending operator). */
    move(motion: Motion, count: number, extend: boolean): boolean
    /** Select a text object. `change` carries cw's special word bound. */
    selectObject(object: TextObject, around: boolean, change?: boolean): boolean
    /** Turn the caret into a whole-line selection, extending from the current
     * one when `extend` (V / V+j). `count` selects that many lines. */
    selectLines(count: number, extend: boolean): boolean
    /** v from line mode / V from char mode. */
    convertSelection(kind: "char" | "line"): boolean
    swapSelectionEnds(): boolean
    /** Collapse to the lower end, the upper end, or the active (head) end. */
    collapseSelection(to: "start" | "end" | "focus"): boolean
    /** Opaque selection snapshot for a read-only operator (y), which leaves
     * the editor exactly as it found it. */
    saveSelection(): unknown
    restoreSelection(snapshot: unknown): boolean

    // ------------------------------------------------------------- edits

    /** Delete the selection. `keepCaret` asks a rich page to put the caret
     * where the changed text began (Vim's c); a plain delete leaves the
     * page's own caret. */
    deleteSelection(linewise: boolean, keepCaret?: boolean): Promise<EditResult>
    /** Visual put. `registerLinewise` says the register is whole lines: over
     * a character selection those lines replace the touched line units,
     * while a charwise register over selected lines becomes the first line's
     * text. */
    replaceSelection(text: string, registerLinewise?: boolean): Promise<EditResult>
    /** r: replace the character under the caret. */
    replaceChar(char: string, count: number): Promise<EditResult>
    /** x: delete characters up to the line end. */
    deleteChars(count: number): Promise<EditResult>
    /** D: delete from the caret to the line end. */
    deleteToLineEnd(): Promise<EditResult>
    /** dd: remove whole lines. */
    deleteLine(count: number): Promise<EditResult>
    /** cc: empty the caret's line, keeping its block. */
    clearLine(): Promise<EditResult>
    openLine(where: "above" | "below"): Promise<EditResult>
    put(text: string, linewise: boolean, after: boolean): Promise<EditResult>
    indent(shift: 1 | -1, linewise: boolean): Promise<EditResult>
    undo(): Promise<boolean>
    redo(): Promise<boolean>

    // ------------------------------------------- whole-document semantics

    search(query: string, direction: "forward" | "backward"): boolean
    /** Select the current or next occurrence of a query, as Vim's gn/gN.
     * `count` picks the count-th match; `extend` stretches a visual
     * selection to the next match instead of replacing it. */
    searchMatch(
        query: string,
        direction: "forward" | "backward",
        count?: number,
        extend?: boolean,
    ): boolean
    searchWord(direction: "forward" | "backward"): boolean

    // ----------------------------------------------------------- terminal

    focus(): void
    reveal(): void
    /** Insert-mode hook: commit an empty soft line to a block boundary. Only
     * rich adapters implement it. */
    promoteSoftLine?(): Promise<boolean>
}

/** A logical position, used only by adapter implementations and tests. It is
 * deliberately absent from `EditorAdapter`. */
export interface Point {
    line: number
    column: number
}
