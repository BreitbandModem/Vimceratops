/** The editor sandbox registry.
 *
 * Adding an editor is a source bundle plus an entry here. The build reads
 * this file, and the e2e suite iterates it to run the shared command matrix.
 * Keep this file dependency-free: `build.mjs` transpiles it without a
 * TypeScript toolchain.
 */

export type SandboxKind = "rich" | "code" | "block" | "plain"

/** Surface features a capability can require. The shared matrix skips a case
 * whose requirements the sandbox does not declare, and the coverage report
 * records the gap as an explicit notApplicable cell. */
export type SurfaceRequirement =
    | "multiline"
    | "plainText"
    | "singleLine"
    | "brackets"
    | "lists"
    | "iframe"
    | "shadowRoot"
    | "history"
    | "selectionDirection"
    | "wrapping"

/** Per-sandbox capability exclusions. A notApplicable entry needs a reason;
 * a knownBugs entry names the tracked gap and still counts against coverage. */
export interface SandboxCapabilities {
    notApplicable?: Record<string, string>
    knownBugs?: Record<string, string>
}

export interface Sandbox {
    /** Stable id used in test names, `knownFailures`, and the summary table. */
    id: string
    /** URL path the sandbox is served from, e.g. "/jira". */
    page: string
    /** Source entry in `e2e/sandboxes/`; bundled to `dist/<name>.js`. */
    bundle: string
    kind: SandboxKind
    /** Surface features this editor exposes. Defaults from `kind` when
     * omitted; a one-line query bar declares `singleLine` instead of
     * `multiline`. */
    supports?: SurfaceRequirement[]
    /** Capability-level exclusions with a reason, and tracked bugs. */
    capabilities?: SandboxCapabilities
    /** Element id to click when focusing the editor; defaults to the mount. */
    editor?: string
    /** Selector to click when focusing; defaults to `#<editor>`. Editors
     * whose centre is chrome (a pill's remove control) point at their text. */
    focus?: string
    /** Hostname to serve the page from, for site policies ("jira.atlassian.net"). */
    host?: string
    /** Extra assets (skins, workers) in this directory, served at /assets/<id>/. */
    assets?: string
    /** Large editors run only when SANDBOX_HEAVY=1. */
    heavy?: boolean
    /** Matrix case ids this editor is known to fail. Remove as they are fixed. */
    knownFailures?: string[]
    /** Matrix case ids that do not apply to this editor (e.g. counts on a
     * single-line bar); they print as `..` instead of running. */
    skip?: string[]
    /** Text the shared matrix installs before each case; defaults to the
     * multi-line canonical fixture. */
    fixture?: string
}

/** The built file a registry entry produces. A `.jsx` entry becomes `.js`. */
export function bundleFile(sandbox: Sandbox): string {
    return sandbox.bundle.replace(/\.jsx$/, ".js")
}

export const SANDBOXES: Sandbox[] = [
    {
        id: "prosemirror",
        page: "/jira",
        bundle: "prosemirror-jira.js",
        kind: "rich",
        editor: "pm-editor",
        host: "jira.atlassian.net",
        capabilities: {
            knownBugs: {
                "edit.delete-line-count":
                    "matrix:2dd — ProseMirror applies one linewise delete but not the counted range.",
                "operator.line-count":
                    "matrix:2dd — the counted linewise operator does not reach ProseMirror's model.",
                "edit.change-line":
                    "matrix:edit-change-line — ProseMirror ignores the empty native insertText used by cc.",
                "visual.linewise":
                    "matrix:visual-line-ops — ProseMirror refuses the element-level block range that V builds.",
            },
        },
        knownFailures: ["2dd", "edit-change-line", "visual-line-ops"],
    },
    {
        id: "quill",
        page: "/slack",
        bundle: "quill-slack.js",
        kind: "rich",
        editor: "editor",
    },
    {
        id: "slate",
        page: "/discord",
        bundle: "slate-discord.jsx",
        kind: "rich",
        editor: "slate-editor",
        capabilities: {
            knownBugs: {
                "visual.linewise":
                    "matrix:visual-line-ops — Slate ignores the page-first delete for an element-level line selection.",
            },
        },
        knownFailures: ["visual-line-ops"],
    },
    {
        // Lexical, Meta's rich-text framework: its own reconciler and
        // beforeinput handling, plus a model-owned history stack.
        id: "lexical",
        page: "/lexical",
        bundle: "lexical-basic.js",
        kind: "rich",
        editor: "lex-editor",
    },
    {
        // CodeMirror 6: document state plus a virtualized contenteditable.
        id: "cm6",
        page: "/codemirror",
        bundle: "codemirror-basic.js",
        kind: "code",
        editor: "cm-content",
        capabilities: {
            knownBugs: {
                "edit.change-line":
                    "matrix:edit-change-line — CodeMirror 6's virtualized contenteditable does not take the empty native insertText.",
            },
        },
        knownFailures: ["edit-change-line"],
    },
    {
        // Ace: rendered document behind a hidden textarea that mirrors only
        // the visible lines, so the engine sees a window onto the document.
        id: "ace",
        page: "/ace",
        bundle: "ace-code.js",
        kind: "code",
        editor: "ace-editor",
        // The hidden textarea mirrors one line, so whole-document paragraph
        // and linewise state cannot be exposed; the surface itself does not
        // have them to read. Selection direction still works for character
        // selections; the visual-line swap case is a tracked gap below.
        capabilities: {
            notApplicable: {
                "motion.paragraph":
                    "Ace's hidden textarea mirrors only the visible line; paragraph boundaries have no whole-document text to read.",
                "operator.paragraph":
                    "Paragraph operators need whole-document paragraph boundaries the hidden textarea does not expose.",
                "visual.linewise":
                    "Whole-document line selection cannot be represented on the hidden textarea.",
                "visual.swap":
                    "The mirrored input does not carry the selection direction a visual swap needs.",
                "operator.document":
                    "A linewise dgg/dG needs a whole-document line range the hidden textarea does not expose.",
                "edit.delete-line-count":
                    "The hidden textarea exposes one visible line, so a counted linewise delete has no range.",
                "operator.line-count":
                    "The hidden textarea exposes one visible line, so a counted linewise operator has no range.",
                "operator.find":
                    "The mirrored textarea cannot run backward find/till captures over the full document.",
                "search.forward":
                    "Whole-document search needs text the hidden textarea does not mirror.",
                "search.backward":
                    "Whole-document search needs text the hidden textarea does not mirror.",
                "search.next":
                    "Whole-document search needs text the hidden textarea does not mirror.",
                "search.word":
                    "Whole-document search needs text the hidden textarea does not mirror.",
                "insert.open-line":
                    "Opening a line through the mirrored textarea leaves extra blank lines Ace owns.",
                "edge.whitespace":
                    "The hidden textarea mirror normalizes the leading whitespace this case needs.",
                "edge.long-document":
                    "The hidden textarea only exposes the visible window, not the long document.",
            },
        },
        skip: [
            "2dd",
            "nav-paragraph", "nav-paragraph-blank", "nav-visual-line",
            "nav-operator-document", "nav-word-boundary",
            "nav-visual-swap", "operator-paragraph", "operator-find",
            "search-word", "search-prompt", "insert-open-lines",
            "visual-line-ops", "edge-whitespace", "heavy-long-document",
        ],
    },
    {
        // Datadog's Druids rich search bar: one line of inline pill atoms
        // with a non-editable remove control inside the editable root.
        id: "datadog",
        page: "/datadog",
        bundle: "datadog-pillbar.js",
        kind: "rich",
        editor: "dd-editor",
        focus: "#dd-editor .pill-value",
        fixture: "alpha beta gamma",
        // A query bar is one logical line: there is no second line to open
        // or remove, and no paragraph/document walk. Capability-level
        // exclusions live here; case applicability follows from `supports`.
        supports: ["singleLine", "history", "selectionDirection", "brackets"],
        capabilities: {
            notApplicable: {
                "motion.line": "A query bar is a single logical line.",
                "motion.paragraph": "A query bar has no paragraphs.",
                "motion.page": "A query bar is shorter than one page.",
                "motion.column": "A query bar has no second line to preserve a column across.",
                "motion.document": "Document start and end are both the one line.",
                "visual.line": "A query bar cannot move a visual selection by lines.",
                "visual.linewise": "A query bar has no whole-line selection.",
                "operator.line-count": "A query bar has no second line to count.",
                "operator.document": "A query bar has no document-wide line range.",
                "operator.paragraph": "A query bar has no paragraphs.",
                "operator.text-objects.paragraph": "A query bar has no paragraphs.",
                "visual.text-objects.paragraph": "A query bar has no paragraphs.",
                "insert.open-line": "A query bar cannot open a second line.",
                "edit.delete-line-count": "A query bar has no second line.",
                "edge.trailing-blank": "A query bar has no trailing lines.",
                "edge.linewise-blocks": "A query bar has no linewise blocks.",
                "edge.whitespace": "A query bar trims and collapses whitespace when it builds pills.",
                "edge.long-document": "A query bar is not a long document.",
            },
        },
        // A query bar trims and collapses whitespace; the edge case needs
        // raw leading/trailing whitespace the surface does not keep.
        skip: ["edge-whitespace"],
    },
    {
        // A plain textarea with no framework or model.
        id: "textarea",
        page: "/textarea",
        bundle: "textarea-plain.js",
        kind: "plain",
        editor: "plain-textarea",
        supports: [
            "multiline", "plainText", "brackets",
            "history", "selectionDirection",
        ],
    },
    {
        // A single-line text input: no line, paragraph or document motions.
        id: "input",
        page: "/input",
        bundle: "input-single-line.js",
        kind: "plain",
        editor: "single-input",
        fixture: "alpha beta gamma",
        supports: [
            "singleLine", "plainText", "brackets",
            "history", "selectionDirection",
        ],
        capabilities: {
            notApplicable: {
                "edit.delete-line":
                    "A single-line input has no linewise delete channel; clearing it is a text edit, not dd.",
                "operator.line":
                    "A single-line input has no linewise operator target.",
            },
        },
        // dd is the linewise delete case; the surface has no line to delete.
        skip: ["dd"],
    },
    {
        // A hand-rolled contenteditable with one block per line and no
        // framework to reconcile the DOM.
        id: "contenteditable",
        page: "/contenteditable",
        bundle: "contenteditable-plain.js",
        kind: "rich",
        editor: "ce-plain",
        supports: [
            "multiline", "brackets", "history",
            "selectionDirection", "wrapping",
        ],
    },
    {
        // Notion's multi-root shape: block wrappers with separate editable
        // leaves, so the focused editor is a leaf rather than the block.
        id: "notion",
        page: "/notion",
        bundle: "contenteditable-notion.js",
        kind: "block",
        editor: "notion-root",
        focus: "#notion-root [data-content-editable-leaf]",
        supports: [
            "multiline", "brackets", "history",
            "selectionDirection", "wrapping",
        ],
    },
]
