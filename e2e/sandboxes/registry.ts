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
    | "keyOnly"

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
    /** A focused site surface runs only these matrix case ids; all other
     * capability cells are explicit notApplicable for this sandbox. */
    cases?: string[]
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
    },
    {
        // Ace: the document lives in Ace's session; the hidden textarea is
        // only the input mirror. Reads run on the model surface (M2), while
        // writes still go through the page's own keys until M3.
        id: "ace",
        page: "/ace",
        bundle: "ace-code.js",
        kind: "code",
        editor: "ace-editor",
        // The migrated read path (motions, find, search) answers from Ace's
        // session. Writes, visual mode and linewise operators still use the
        // native-key channel, so they stay excluded until the surface writes
        // land in M3.
        capabilities: {
            notApplicable: {
                "operator.paragraph":
                    "Paragraph operators are writes; the write path lands with the surface writes (M3).",
                "visual.linewise":
                    "Visual-line selection still runs on the mirrored textarea; the visual lane is re-based after the surface writes (M3).",
                "visual.swap":
                    "Visual swap still reads the mirrored textarea's selection; the visual lane is re-based after the surface writes (M3).",
                "operator.document":
                    "A linewise dgg/dG is a write; the write path lands with the surface writes (M3).",
                "edit.delete-line-count":
                    "2dd is a write; the write path lands with the surface writes (M3).",
                "operator.line-count":
                    "A counted linewise operator is a write; the write path lands with the surface writes (M3).",
                "operator.find":
                    "dfx/ctx are writes through the operator; the write path lands with the surface writes (M3).",
                "insert.open-line":
                    "Opening a line is a write; the write path lands with the surface writes (M3).",
            },
        },
        skip: [
            "2dd",
            "nav-visual-line",
            "nav-operator-document",
            "nav-visual-swap", "operator-paragraph", "operator-find",
            "insert-open-lines",
            "visual-line-ops",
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
    {
        // A list-schema contenteditable: lines are <li> units and Tab /
        // Shift+Tab nest them, which is what >>/<< drive.
        id: "list",
        page: "/list",
        bundle: "list-contenteditable.js",
        kind: "rich",
        editor: "list-editor",
        supports: [
            "multiline", "brackets", "lists", "history",
            "selectionDirection", "wrapping",
        ],
    },
    {
        // Google Docs' accessibility mirror: a hidden key-only iframe. Only
        // the key-only matrix case applies; the real document DOM is not
        // available to an extension.
        id: "docs",
        page: "/docs",
        bundle: "docs-keyonly.js",
        kind: "rich",
        editor: "docs-frame",
        focus: "#docs-frame",
        assets: "docs-assets",
        supports: ["keyOnly"],
        cases: ["site-keyonly"],
    },
]
