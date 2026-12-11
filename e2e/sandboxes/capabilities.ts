/** The declared editor capabilities, the single source of truth for matrix
 * coverage.
 *
 * Every command in `src/vim/commands.ts` must appear here (or in
 * `INTERNAL_COMMANDS`), and every key listed on a capability must exist in
 * the production mode maps. `tests/matrix_coverage.test.ts` enforces both, so
 * this file cannot drift into a wish list.
 *
 * `status` is the product's declaration, not the test's hope:
 *
 * - `supported`  — must have a matrix case on every applicable surface, or a
 *                  reasoned per-sandbox exclusion.
 * - `site-only`  — only meaningful on a specific site/editor surface (list
 *                  indentation, Docs' accessibility mirror, shadow roots).
 *                  Dedicated e2e suites own it; the generic matrix does not.
 * - `unsupported`— deliberately absent from the product. It must not appear
 *                  as a permanent xfail.
 */

import type { SurfaceRequirement } from "./registry"

export type CapabilityKind =
    | "edit"
    | "motion"
    | "operator"
    | "visual"
    | "insert"
    | "search"
    | "history"
    | "register"
    | "site"
    | "edge"

export type CapabilityStatus = "supported" | "site-only" | "unsupported"

/** Keys per mode, for the keymap-fidelity check. A sequence such as `2dd`
 * is allowed: the check strips a leading count and accepts a multi-key
 * sequence whose first key is bound. */
export interface CapabilityKeys {
    normal?: string[]
    visual?: string[]
    visualline?: string[]
    operator?: string[]
    insert?: string[]
}

export interface Capability {
    id: string
    kind: CapabilityKind
    /** Command names from `vimCommands`, or commands the composite maps use. */
    commands?: string[]
    keys?: CapabilityKeys
    /** Surface features this capability needs. A sandbox that does not
     * declare one gets an explicit "surface lacks ..." notApplicable cell. */
    requires?: SurfaceRequirement[]
    status: CapabilityStatus
    /** Why a capability is site-only or unsupported. Required for both. */
    note?: string
}

/** Commands that exist only to support transient modes. They are not user
 * capabilities themselves; the capability that enters the mode lists them. */
export const INTERNAL_COMMANDS = [
    "char_cancel",
    "operator_cancel",
    "visual_motion",
    "visual_line_to_char",
]

export const CAPABILITIES: Capability[] = [
    // --- edit ------------------------------------------------------------
    {
        id: "edit.delete-char",
        kind: "edit",
        commands: ["delete_under_caret"],
        keys: { normal: ["x"] },
        status: "supported",
    },
    {
        id: "edit.delete-char-count",
        kind: "edit",
        commands: ["delete_under_caret"],
        keys: { normal: ["3x"] },
        status: "supported",
    },
    {
        id: "edit.replace-char",
        kind: "edit",
        commands: ["replace", "char_apply"],
        keys: { normal: ["r"] },
        status: "supported",
    },
    {
        id: "edit.delete-to-line-end",
        kind: "edit",
        commands: ["delete_to_line_end"],
        keys: { normal: ["D"] },
        status: "supported",
    },
    {
        id: "edit.delete-line",
        kind: "edit",
        commands: ["delete_line"],
        keys: { normal: ["dd"] },
        status: "supported",
    },
    {
        id: "edit.delete-line-count",
        kind: "edit",
        commands: ["delete_line"],
        keys: { normal: ["2dd"] },
        requires: ["multiline"],
        status: "supported",
    },
    {
        id: "edit.yank-to-line-end",
        kind: "edit",
        commands: ["yank_to_line_end"],
        keys: { normal: ["Y"] },
        status: "supported",
    },
    {
        id: "edit.change-line",
        kind: "edit",
        commands: ["change_line"],
        keys: { normal: ["cc"] },
        status: "supported",
    },
    {
        id: "edit.put-after",
        kind: "edit",
        commands: ["put_after"],
        keys: { normal: ["p"] },
        status: "supported",
    },
    {
        id: "edit.put-before",
        kind: "edit",
        commands: ["put_before"],
        keys: { normal: ["P"] },
        status: "supported",
    },
    {
        id: "edit.indent",
        kind: "edit",
        commands: ["indent"],
        keys: { normal: [">>"] },
        status: "site-only",
        note: ">> only nests a list item; list-schema editors are covered by editor_indent.local.test.ts.",
    },
    {
        id: "edit.outdent",
        kind: "edit",
        commands: ["outdent"],
        keys: { normal: ["<<"] },
        status: "site-only",
        note: "<< only lifts a list item; list-schema editors are covered by editor_indent.local.test.ts.",
    },
    {
        id: "count.repeat",
        kind: "edit",
        keys: { normal: ["3x", "2j", "2w"] },
        status: "supported",
    },
    {
        id: "count.operator",
        kind: "operator",
        keys: { normal: ["2dd", "d2w"] },
        status: "supported",
    },

    // --- insert ----------------------------------------------------------
    {
        id: "insert.basic",
        kind: "insert",
        keys: { normal: ["i", "a", "I", "A", "C"] },
        status: "supported",
    },
    {
        id: "insert.open-line",
        kind: "insert",
        commands: ["open_below", "open_above"],
        keys: { normal: ["o", "O"] },
        requires: ["multiline"],
        status: "supported",
    },
    {
        id: "insert.text",
        kind: "insert",
        status: "supported",
    },
    {
        id: "insert.escape",
        kind: "insert",
        keys: { insert: ["<Escape>"] },
        status: "supported",
    },

    // --- motions ---------------------------------------------------------
    {
        id: "motion.char",
        kind: "motion",
        commands: ["forward_char", "backward_char"],
        keys: { normal: ["h", "l"] },
        status: "supported",
    },
    {
        id: "motion.line",
        kind: "motion",
        commands: ["next_line", "previous_line"],
        keys: { normal: ["j", "k"] },
        requires: ["multiline"],
        status: "supported",
    },
    {
        id: "motion.word",
        kind: "motion",
        commands: ["forward_word", "backward_word", "motion"],
        keys: { normal: ["w", "b", "e", "ge"] },
        status: "supported",
    },
    {
        id: "motion.big-word",
        kind: "motion",
        commands: ["motion"],
        keys: { normal: ["W", "B", "E", "gE"] },
        status: "supported",
    },
    {
        id: "motion.line-bounds",
        kind: "motion",
        commands: ["motion"],
        keys: { normal: ["0", "^", "_", "$"] },
        status: "supported",
    },
    {
        id: "motion.document",
        kind: "motion",
        commands: ["motion"],
        keys: { normal: ["gg", "G"] },
        requires: ["multiline"],
        status: "supported",
    },
    {
        id: "motion.find",
        kind: "motion",
        commands: ["find", "till", "find_backward", "till_backward"],
        keys: { normal: ["f", "t", "F", "T"] },
        status: "supported",
    },
    {
        id: "motion.find-repeat",
        kind: "motion",
        commands: ["find_repeat", "find_repeat_reverse"],
        keys: { normal: [";", ","] },
        status: "supported",
    },
    {
        id: "motion.paragraph",
        kind: "motion",
        commands: ["motion"],
        keys: { normal: ["{", "}"] },
        requires: ["multiline"],
        status: "supported",
    },
    {
        id: "motion.bracket",
        kind: "motion",
        commands: ["motion"],
        keys: { normal: ["%"] },
        status: "supported",
    },
    {
        id: "motion.page",
        kind: "motion",
        commands: ["motion"],
        keys: { normal: ["<C-u>", "<C-d>"] },
        requires: ["multiline"],
        status: "supported",
    },
    {
        id: "motion.column",
        kind: "motion",
        keys: { normal: ["j", "k"] },
        requires: ["multiline"],
        status: "supported",
    },

    // --- operators -------------------------------------------------------
    {
        id: "operator.word",
        kind: "operator",
        commands: ["operator_start", "operator_apply"],
        keys: { normal: ["d"], operator: ["w", "b", "W", "B", "e", "E"] },
        status: "supported",
    },
    {
        id: "operator.word-count",
        kind: "operator",
        commands: ["operator_apply"],
        keys: { operator: ["w", "e"] },
        status: "supported",
    },
    {
        id: "operator.line",
        kind: "operator",
        commands: ["operator_apply"],
        keys: { operator: ["d", "c", "y"] },
        status: "supported",
    },
    {
        id: "operator.line-count",
        kind: "operator",
        commands: ["operator_apply"],
        keys: { operator: ["d"] },
        requires: ["multiline"],
        status: "supported",
    },
    {
        id: "operator.bounds",
        kind: "operator",
        commands: ["operator_apply"],
        keys: { operator: ["0", "^", "$"] },
        status: "supported",
    },
    {
        id: "operator.document",
        kind: "operator",
        commands: ["operator_apply"],
        keys: { operator: ["gg", "G"] },
        requires: ["multiline"],
        status: "supported",
    },
    {
        id: "operator.paragraph",
        kind: "operator",
        commands: ["operator_apply"],
        keys: { operator: ["{", "}"] },
        requires: ["multiline"],
        status: "supported",
    },
    {
        id: "operator.bracket",
        kind: "operator",
        commands: ["operator_apply"],
        keys: { operator: ["%"] },
        status: "supported",
    },
    {
        id: "operator.text-objects.word",
        kind: "operator",
        commands: ["operator_apply"],
        keys: { operator: ["iw", "aw"] },
        status: "supported",
    },
    {
        id: "operator.text-objects.big-word",
        kind: "operator",
        commands: ["operator_apply"],
        keys: { operator: ["iW", "aW"] },
        status: "supported",
    },
    {
        id: "operator.text-objects.quotes",
        kind: "operator",
        commands: ["operator_apply"],
        keys: { operator: ['i"', 'a"', "i'", "a'", "i`", "a`"] },
        status: "supported",
    },
    {
        id: "operator.text-objects.brackets",
        kind: "operator",
        commands: ["operator_apply"],
        keys: { operator: ["i(", "a(", "ib", "ab"] },
        status: "supported",
    },
    {
        id: "operator.text-objects.paragraph",
        kind: "operator",
        commands: ["operator_apply"],
        keys: { operator: ["ip", "ap"] },
        requires: ["multiline"],
        status: "supported",
    },
    {
        id: "operator.find",
        kind: "operator",
        commands: [
            "operator_apply", "char_apply", "find", "till",
            "find_backward", "till_backward",
        ],
        keys: { normal: ["d", "c", "y"] },
        status: "supported",
    },

    // --- visual ----------------------------------------------------------
    {
        id: "visual.char",
        kind: "visual",
        commands: ["visual_forward_char", "visual_backward_char"],
        keys: { visual: ["h", "l", "0", "$"] },
        status: "supported",
    },
    {
        id: "visual.line",
        kind: "visual",
        commands: ["visual_next_line", "visual_previous_line", "visual_motion"],
        keys: { visual: ["j", "k"] },
        requires: ["multiline"],
        status: "supported",
    },
    {
        id: "visual.word",
        kind: "visual",
        commands: [
            "visual_forward_word", "visual_backward_word", "visual_motion",
        ],
        keys: { visual: ["w", "b", "e", "W", "B", "E", "gE"] },
        status: "supported",
    },
    {
        id: "visual.linewise",
        kind: "visual",
        commands: [
            "visual_line_start", "visual_line_next",
            "visual_line_previous", "visual_line_motion",
        ],
        keys: { visualline: ["j", "k", "G", "gg"] },
        requires: ["multiline"],
        status: "supported",
    },
    {
        id: "visual.swap",
        kind: "visual",
        commands: ["visual_swap_ends", "visual_line_swap_ends"],
        keys: { visual: ["o"], visualline: ["o"] },
        status: "supported",
    },
    {
        id: "visual.delete",
        kind: "visual",
        commands: ["visual_delete", "visual_line_delete"],
        keys: { visual: ["d", "x"], visualline: ["d", "x"] },
        status: "supported",
    },
    {
        id: "visual.change",
        kind: "visual",
        commands: ["visual_change", "visual_line_change"],
        keys: { visual: ["c"], visualline: ["c"] },
        status: "supported",
    },
    {
        id: "visual.yank",
        kind: "visual",
        commands: ["visual_yank", "visual_line_yank"],
        keys: { visual: ["y"], visualline: ["y"] },
        status: "supported",
    },
    {
        id: "visual.put",
        kind: "visual",
        commands: ["visual_put", "visual_line_put"],
        keys: { visual: ["p"], visualline: ["p"] },
        status: "supported",
    },
    {
        id: "visual.deselect",
        kind: "visual",
        commands: ["visual_deselect", "visual_line_deselect"],
        keys: { visual: ["<Escape>"], visualline: ["<Escape>"] },
        status: "supported",
    },
    {
        id: "visual.indent",
        kind: "visual",
        commands: [
            "visual_indent", "visual_outdent",
            "visual_line_indent", "visual_line_outdent",
        ],
        keys: { visual: [">", "<"], visualline: [">", "<"] },
        status: "site-only",
        note: "Visual >/< only re-nest list items; covered by editor_indent.local.test.ts.",
    },
    {
        id: "visual.text-objects.word",
        kind: "visual",
        commands: [
            "visual_inside_word", "visual_around_word",
            "visual_inside_big_word", "visual_around_big_word",
        ],
        keys: { visual: ["iw", "aw", "iW", "aW"] },
        status: "supported",
    },
    {
        id: "visual.text-objects.quotes",
        kind: "visual",
        commands: [
            "visual_inside_quotes", "visual_around_quotes",
            "visual_inside_single_quotes", "visual_around_single_quotes",
            "visual_inside_backticks", "visual_around_backticks",
        ],
        keys: { visual: ['i"', 'a"', "i'", "a'", "i`", "a`"] },
        status: "supported",
    },
    {
        id: "visual.text-objects.brackets",
        kind: "visual",
        commands: [
            "visual_inside_parens", "visual_around_parens",
            "visual_inside_brackets", "visual_around_brackets",
        ],
        keys: { visual: ["i(", "a(", "ib", "ab"] },
        status: "supported",
    },
    {
        id: "visual.text-objects.paragraph",
        kind: "visual",
        commands: ["visual_inside_paragraph", "visual_around_paragraph"],
        keys: { visual: ["ip", "ap"] },
        requires: ["multiline"],
        status: "supported",
    },

    // --- search ----------------------------------------------------------
    {
        id: "search.forward",
        kind: "search",
        commands: ["search"],
        keys: { normal: ["/"] },
        status: "supported",
    },
    {
        id: "search.backward",
        kind: "search",
        commands: ["search_backward"],
        keys: { normal: ["?"] },
        status: "supported",
    },
    {
        id: "search.next",
        kind: "search",
        commands: ["search_next", "search_previous"],
        keys: { normal: ["n", "N"] },
        status: "supported",
    },
    {
        id: "search.word",
        kind: "search",
        commands: ["search_word_forward", "search_word_backward"],
        keys: { normal: ["*", "#"] },
        status: "supported",
    },

    // --- history ---------------------------------------------------------
    {
        id: "history.undo",
        kind: "history",
        commands: ["undo"],
        keys: { normal: ["u"] },
        status: "supported",
    },
    {
        id: "history.redo",
        kind: "history",
        commands: ["redo"],
        keys: { normal: ["<C-r>"] },
        status: "supported",
    },

    // --- registers -------------------------------------------------------
    {
        id: "register.unnamed",
        kind: "register",
        keys: { normal: ["p", "P", "y"] },
        status: "supported",
    },
    {
        id: "register.named",
        kind: "register",
        status: "unsupported",
        note: "Named/numbered registers are out of scope; only the unnamed register exists.",
    },

    // --- edge cases ------------------------------------------------------
    { id: "edge.empty", kind: "edge", status: "supported" },
    {
        id: "edge.trailing-blank",
        kind: "edge",
        requires: ["multiline"],
        status: "supported",
    },
    { id: "edge.whitespace", kind: "edge", status: "supported" },
    { id: "edge.unicode", kind: "edge", status: "supported" },
    {
        id: "edge.linewise-blocks",
        kind: "edge",
        requires: ["multiline"],
        status: "supported",
    },
    { id: "edge.mouse", kind: "edge", status: "supported" },
    {
        id: "edge.long-document",
        kind: "edge",
        requires: ["multiline"],
        status: "supported",
    },

    // --- site-only surfaces ---------------------------------------------
    {
        id: "site.iframe",
        kind: "site",
        status: "site-only",
        note: "Covered by editor_iframe.local.test.ts; the shared matrix serves one top-frame document.",
    },
    {
        id: "site.shadow-root",
        kind: "site",
        status: "site-only",
        note: "Covered by editor_shadow_dom.local.test.ts; a shadow root needs its own page shell.",
    },
    {
        id: "site.keyonly-docs",
        kind: "site",
        status: "site-only",
        note: "Google Docs' accessibility mirror is a live-site surface covered by editor_sites.local.test.ts and the manual checklist.",
    },
]

/** Bindings the matrix installs on top of the production maps. They are
 * test-only: a real `/` opens the prompt, while the matrix needs a
 * deterministic query to exercise the search command across every sandbox. */
export const TEST_ONLY_BINDINGS: Record<string, string> = {
    "/": "vim.search beta",
    "?": "vim.search_backward beta",
}

/** Why each test-only binding exists. The fidelity test rejects an
 * unexplained override. */
export const TEST_ONLY_BINDING_REASONS: Record<string, string> = {
    "/": "A real / opens the command-line prompt; the matrix supplies a fixed query so the command itself is exercised on every sandbox.",
    "?": "A real ? opens the command-line prompt; the matrix supplies a fixed query so the backward command itself is exercised on every sandbox.",
}

export const CAPABILITY_BY_ID = new Map(
    CAPABILITIES.map(capability => [capability.id, capability]),
)
