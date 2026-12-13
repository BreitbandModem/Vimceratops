/** The neutral semantic-key vocabulary shared by the site policies, the
 * router fallback and the tests. No DOM and no policy matching: this module
 * is the key-recipe table, not a site profile. */
import { SyntheticKey } from "../dom/keys"

/** A Vim operation that may fall back to native keys on a key-only site. */
export type SemanticKey =
    | "forward_char"
    | "backward_char"
    | "next_line"
    | "previous_line"
    | "forward_word"
    | "backward_word"
    | "forward_word_end"
    | "backward_word_end"
    | "line_start"
    | "line_first_nonblank"
    | "line_end"
    | "document_start"
    | "document_end"
    | "previous_paragraph"
    | "next_paragraph"
    | "half_page_up"
    | "half_page_down"
    | "delete_char"
    | "delete_backward_char"
    | "delete_to_line_end"
    | "open_below"
    | "open_above"
    | "undo"
    | "redo"

export const genericKeys: Record<SemanticKey, SyntheticKey[]> = {
    forward_char: [{ key: "ArrowRight" }],
    backward_char: [{ key: "ArrowLeft" }],
    next_line: [{ key: "ArrowDown" }],
    previous_line: [{ key: "ArrowUp" }],
    forward_word: [{ key: "ArrowRight", ctrlKey: true }],
    backward_word: [{ key: "ArrowLeft", ctrlKey: true }],
    forward_word_end: [{ key: "ArrowRight", ctrlKey: true }],
    backward_word_end: [{ key: "ArrowLeft", ctrlKey: true }],
    line_start: [{ key: "Home" }],
    line_first_nonblank: [{ key: "Home" }],
    line_end: [{ key: "End" }],
    document_start: [{ key: "Home", ctrlKey: true }],
    document_end: [{ key: "End", ctrlKey: true }],
    previous_paragraph: [{ key: "ArrowUp", ctrlKey: true }],
    next_paragraph: [{ key: "ArrowDown", ctrlKey: true }],
    half_page_up: [{ key: "PageUp" }],
    half_page_down: [{ key: "PageDown" }],
    delete_char: [{ key: "Delete" }],
    delete_backward_char: [{ key: "Backspace" }],
    delete_to_line_end: [{ key: "End", shiftKey: true }, { key: "Backspace" }],
    open_below: [{ key: "End" }, { key: "Enter", shiftKey: true }],
    open_above: [{ key: "Home" }, { key: "Enter", shiftKey: true }],
    undo: [{ key: "z", ctrlKey: true }],
    redo: [{ key: "y", ctrlKey: true }],
}

/** Map a Vim block motion to the semantic operation Docs-style targets
 * understand. Motions without a faithful key equivalent return null. */
export function semanticKeyForMotion(motion: string): SemanticKey | null {
    switch (motion) {
        case "line_start": return "line_start"
        case "line_first_nonblank": return "line_first_nonblank"
        case "line_end": return "line_end"
        case "big_word": return "forward_word"
        case "backward_big_word": return "backward_word"
        case "word_end":
        case "big_word_end": return "forward_word_end"
        case "backward_word_end":
        case "backward_big_word_end": return "backward_word_end"
        case "previous_paragraph": return "previous_paragraph"
        case "next_paragraph": return "next_paragraph"
        case "half_page_up": return "half_page_up"
        case "half_page_down": return "half_page_down"
        case "document_start": return "document_start"
        case "document_end": return "document_end"
        default: return null
    }
}

