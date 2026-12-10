/** The editor sandbox registry.
 *
 * Adding an editor is a source bundle plus an entry here. The build reads
 * this file, and the e2e suite iterates it to run the shared command matrix.
 * Keep this file dependency-free: `build.mjs` transpiles it without a
 * TypeScript toolchain.
 */

export type SandboxKind = "rich" | "code" | "block"

export interface Sandbox {
    /** Stable id used in test names, `knownFailures`, and the summary table. */
    id: string
    /** URL path the sandbox is served from, e.g. "/jira". */
    page: string
    /** Source entry in `e2e/sandboxes/`; bundled to `dist/<name>.js`. */
    bundle: string
    kind: SandboxKind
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
        // 2dd ignores the count.
        knownFailures: ["2dd"],
    },
    {
        id: "quill",
        page: "/slack",
        bundle: "quill-slack.js",
        kind: "rich",
        editor: "editor",
        // 3x shifts the caret after the first delete; 2dd ignores the count.
        knownFailures: ["3x", "2dd"],
    },
    {
        id: "slate",
        page: "/discord",
        bundle: "slate-discord.jsx",
        kind: "rich",
        editor: "slate-editor",
        // 3x and 2dd ignore the count.
        knownFailures: ["3x", "2dd"],
    },
    {
        // Lexical, Meta's rich-text framework: its own reconciler and
        // beforeinput handling, plus a model-owned history stack.
        id: "lexical",
        page: "/lexical",
        bundle: "lexical-basic.js",
        kind: "rich",
        editor: "lex-editor",
        // Counts on repeat and linewise operators are deferred, as for the
        // other rich editors.
        knownFailures: ["3x", "2dd"],
    },
    {
        // CodeMirror 6: document state plus a virtualized contenteditable.
        id: "cm6",
        page: "/codemirror",
        bundle: "codemirror-basic.js",
        kind: "code",
        editor: "cm-content",
        // Counts on repeat and linewise operators are deferred.
        knownFailures: ["3x", "2dd"],
    },
    {
        // Ace: rendered document behind a hidden textarea that mirrors only
        // the visible lines, so the engine sees a window onto the document.
        id: "ace",
        page: "/ace",
        bundle: "ace-code.js",
        kind: "code",
        editor: "ace-editor",
        // The operator's count is still not carried into dd. The hidden
        // textarea mirrors one line, so paragraph/document linewise motions
        // and visual-line/direction state have no full document to read.
        knownFailures: [
            "2dd", "nav-paragraph", "nav-visual-line",
            "nav-visual-swap", "nav-operator-document",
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
        // A query bar is one logical line: the matrix's fixture is one line
        // of pills, a linewise put has no second line to open, and 2dd has
        // no second line to remove (so it would pass without exercising the
        // count).
        fixture: "alpha beta gamma",
        skip: [
            "p", "2dd",
            // A query bar has no second line, paragraph or document walk.
            "nav-line", "nav-line-bounds", "nav-paragraph", "nav-bracket",
            "nav-visual-line", "nav-visual-line-move",
            "nav-visual-line-bounds",
            "nav-operator-word", "nav-operator-bounds",
            "nav-operator-document", "nav-counts-line",
        ],
        // The count repeat needs the asynchronous caret restore the page
        // applies after a pill edit; counts stay deferred.
        knownFailures: ["3x"],
    },
]
