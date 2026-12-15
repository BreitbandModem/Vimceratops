/** Machine-readable matrix case metadata.
 *
 * This file is the source of truth for what each case covers and which
 * surfaces it needs. The e2e suite owns the `run` bodies and asserts every
 * case id has a run body; `tests/matrix_coverage.test.ts` owns the gate.
 * Keeping metadata separate lets a normal (non-browser) unit test check
 * coverage in CI without launching Firefox.
 */

import type { SurfaceRequirement } from "./registry"

export type MatrixGroup =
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

export interface MatrixCaseSpec {
    id: string
    group: MatrixGroup
    /** Capability ids from `capabilities.ts`. */
    covers: string[]
    /** Surface features needed to run the case. A sandbox that declares a
     * different surface gets `..` instead of a run and a reasoned
     * notApplicable cell in the coverage report. */
    requires?: SurfaceRequirement[]
    /** Large-document cases run only with SANDBOX_HEAVY=1. */
    heavy?: boolean
}

export const CASE_SPECS: MatrixCaseSpec[] = [
    // --- edit ------------------------------------------------------------
    { id: "x", group: "edit", covers: ["edit.delete-char"] },
    {
        id: "3x",
        group: "edit",
        covers: ["edit.delete-char-count", "count.repeat"],
    },
    { id: "r", group: "edit", covers: ["edit.replace-char"] },
    { id: "D", group: "edit", covers: ["edit.delete-to-line-end"] },
    {
        id: "dd",
        group: "edit",
        covers: ["edit.delete-line", "operator.line", "register.unnamed"],
    },
    {
        id: "2dd",
        group: "edit",
        covers: [
            "edit.delete-line-count", "operator.line-count",
            "count.operator",
        ],
        requires: ["multiline"],
    },
    {
        id: "diw",
        group: "operator",
        covers: ["operator.text-objects.word"],
    },
    {
        id: "ciw",
        group: "operator",
        covers: [
            "operator.text-objects.word", "insert.text", "insert.escape",
        ],
    },
    {
        id: "yiw",
        group: "operator",
        covers: [
            "operator.text-objects.word", "register.unnamed",
            "edit.put-after",
        ],
    },
    {
        id: "p",
        group: "edit",
        covers: ["edit.put-after", "register.unnamed"],
        requires: ["multiline"],
    },
    {
        id: "u",
        group: "history",
        covers: ["history.undo", "history.redo"],
    },
    {
        id: "visual",
        group: "visual",
        covers: ["visual.char", "visual.delete", "visual.deselect"],
    },
    {
        id: "mouse",
        group: "edge",
        covers: [
            "edge.mouse", "visual.char", "visual.delete", "visual.deselect",
        ],
    },

    // --- navigation ------------------------------------------------------
    { id: "nav-contract", group: "motion", covers: [] },
    {
        id: "nav-char",
        group: "motion",
        covers: ["motion.char", "count.repeat"],
    },
    {
        id: "nav-line",
        group: "motion",
        covers: ["motion.line", "count.repeat"],
        requires: ["multiline"],
    },
    {
        id: "nav-word",
        group: "motion",
        covers: ["motion.word", "count.repeat"],
    },
    {
        id: "nav-big-word",
        group: "motion",
        covers: ["motion.big-word"],
    },
    {
        id: "nav-line-bounds",
        group: "motion",
        covers: ["motion.line-bounds", "motion.document"],
        requires: ["multiline"],
    },
    {
        id: "nav-find",
        group: "motion",
        covers: ["motion.find", "motion.find-repeat"],
    },
    {
        id: "nav-paragraph",
        group: "motion",
        covers: ["motion.paragraph"],
        requires: ["multiline"],
    },
    {
        id: "nav-paragraph-blank",
        group: "motion",
        covers: ["motion.paragraph"],
        requires: ["multiline"],
    },
    {
        id: "nav-bracket",
        group: "motion",
        covers: ["motion.bracket"],
    },
    {
        id: "nav-bracket-nested",
        group: "motion",
        covers: ["motion.bracket"],
    },
    {
        id: "nav-single-line",
        group: "motion",
        covers: [
            "motion.char", "motion.word", "motion.big-word",
            "motion.line-bounds", "motion.find",
        ],
    },
    {
        id: "nav-column",
        group: "motion",
        covers: ["motion.column"],
        requires: ["multiline"],
    },
    {
        id: "nav-word-boundary",
        group: "motion",
        covers: ["motion.word", "motion.big-word"],
        requires: ["multiline"],
    },
    {
        id: "motion-page",
        group: "motion",
        covers: ["motion.page"],
        requires: ["multiline"],
    },
    {
        id: "nav-visual-char",
        group: "visual",
        covers: ["visual.char"],
    },
    {
        id: "nav-visual-line-bounds",
        group: "visual",
        covers: ["visual.char"],
        requires: ["multiline"],
    },
    {
        id: "nav-visual-line-move",
        group: "visual",
        covers: ["visual.line"],
        requires: ["multiline"],
    },
    {
        id: "nav-visual-word",
        group: "visual",
        covers: ["visual.word"],
    },
    {
        id: "nav-visual-line",
        group: "visual",
        covers: ["visual.linewise"],
        requires: ["multiline"],
    },
    {
        id: "nav-visual-swap",
        group: "visual",
        covers: ["visual.swap"],
    },
    {
        id: "nav-operator-word",
        group: "operator",
        covers: ["operator.word"],
        requires: ["multiline"],
    },
    {
        id: "operator-single-line",
        group: "operator",
        covers: [
            "operator.word", "operator.bounds", "operator.word-count",
            "count.operator",
        ],
    },
    {
        id: "operator-word-count",
        group: "operator",
        covers: ["operator.word-count", "count.operator"],
        requires: ["multiline"],
    },
    {
        id: "nav-operator-bounds",
        group: "operator",
        covers: ["operator.bounds"],
        requires: ["multiline"],
    },
    {
        id: "nav-operator-document",
        group: "operator",
        covers: ["operator.document"],
        requires: ["multiline"],
    },
    {
        id: "operator-paragraph",
        group: "operator",
        covers: ["operator.paragraph"],
        requires: ["multiline"],
    },
    {
        id: "operator-bracket",
        group: "operator",
        covers: ["operator.bracket"],
    },
    {
        id: "operator-text-objects",
        group: "operator",
        covers: [
            "operator.text-objects.quotes", "operator.text-objects.brackets",
            "operator.text-objects.big-word",
        ],
    },
    {
        id: "operator-text-objects-paragraph",
        group: "operator",
        covers: ["operator.text-objects.paragraph"],
        requires: ["multiline"],
    },
    {
        id: "operator-find",
        group: "operator",
        covers: ["operator.find", "motion.find"],
    },
    {
        id: "nav-counts-word",
        group: "motion",
        covers: ["motion.word", "count.repeat"],
    },
    {
        id: "nav-counts-line",
        group: "motion",
        covers: ["motion.line", "count.repeat"],
        requires: ["multiline"],
    },

    // --- insert / edit feature representatives ---------------------------
    {
        id: "edit-change-line",
        group: "edit",
        covers: ["edit.change-line", "insert.text", "insert.escape"],
    },
    {
        id: "edit-yank-line-end",
        group: "edit",
        covers: [
            "edit.yank-to-line-end", "edit.put-before", "register.unnamed",
        ],
    },
    {
        id: "insert-basic",
        group: "insert",
        covers: ["insert.basic", "insert.text", "insert.escape"],
    },
    {
        id: "insert-open-lines",
        group: "insert",
        covers: [
            "insert.open-line", "insert.basic", "insert.text",
            "insert.escape",
        ],
        requires: ["multiline"],
    },

    // --- visual feature representatives ----------------------------------
    {
        id: "visual-change-yank-put",
        group: "visual",
        covers: [
            "visual.change", "visual.yank", "visual.put",
            "register.unnamed", "visual.deselect",
        ],
    },
    {
        id: "visual-line-ops",
        group: "visual",
        covers: [
            "visual.linewise", "visual.delete", "visual.change",
            "visual.yank", "visual.put", "visual.deselect",
        ],
        requires: ["multiline"],
    },
    {
        id: "visual-text-objects",
        group: "visual",
        covers: [
            "visual.text-objects.word", "visual.text-objects.quotes",
            "visual.text-objects.brackets",
        ],
    },
    {
        id: "visual-text-objects-paragraph",
        group: "visual",
        covers: ["visual.text-objects.paragraph"],
        requires: ["multiline"],
    },

    // --- search ----------------------------------------------------------
    {
        id: "search-word",
        group: "search",
        covers: ["search.word", "search.next"],
    },
    {
        id: "search-prompt",
        group: "search",
        covers: ["search.forward", "search.backward", "search.next"],
    },
    {
        id: "search-match",
        group: "search",
        covers: ["search.match"],
    },

    // --- list indentation ------------------------------------------------
    {
        id: "edit-indent",
        group: "edit",
        covers: ["edit.indent", "edit.outdent"],
        requires: ["lists"],
    },
    {
        id: "visual-indent",
        group: "visual",
        covers: ["visual.indent"],
        requires: ["lists"],
    },

    // --- site-only surfaces ----------------------------------------------
    {
        id: "site-keyonly",
        group: "site",
        covers: ["site.keyonly-docs"],
        requires: ["keyOnly"],
    },

    // --- edge cases ------------------------------------------------------
    {
        id: "edge-empty",
        group: "edge",
        covers: ["edge.empty", "insert.basic", "insert.text", "insert.escape"],
    },
    {
        id: "edge-trailing-blank",
        group: "edge",
        covers: ["edge.trailing-blank"],
        requires: ["multiline"],
    },
    {
        id: "edge-whitespace",
        group: "edge",
        covers: ["edge.whitespace", "motion.line-bounds"],
    },
    {
        id: "edge-unicode",
        group: "edge",
        covers: ["edge.unicode", "edit.delete-char"],
    },
    {
        id: "edge-linewise-blocks",
        group: "edge",
        covers: ["edge.linewise-blocks", "operator.line"],
        requires: ["multiline"],
    },
    {
        id: "heavy-long-document",
        group: "edge",
        covers: ["edge.long-document", "motion.document"],
        requires: ["multiline"],
        heavy: true,
    },
]

export const CASE_BY_ID = new Map(CASE_SPECS.map(spec => [spec.id, spec]))

export const GROUP_ORDER: MatrixGroup[] = [
    "edit", "motion", "operator", "visual", "insert",
    "search", "history", "register", "site", "edge",
]
