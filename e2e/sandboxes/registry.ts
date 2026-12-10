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
    /** Hostname to serve the page from, for site policies ("jira.atlassian.net"). */
    host?: string
    /** Extra assets (skins, workers) in this directory, served at /assets/<id>/. */
    assets?: string
    /** Large editors run only when SANDBOX_HEAVY=1. */
    heavy?: boolean
    /** Matrix case ids this editor is known to fail. Remove as they are fixed. */
    knownFailures?: string[]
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
        // 2dd ignores the count; ciw drops the space after the word.
        knownFailures: ["2dd", "ciw"],
    },
    {
        id: "quill",
        page: "/slack",
        bundle: "quill-slack.js",
        kind: "rich",
        editor: "editor",
        // 3x shifts the caret after the first delete; 2dd ignores the count;
        // ciw drops the space after the word; redo does not reapply.
        knownFailures: ["3x", "2dd", "ciw", "u"],
    },
    {
        id: "slate",
        page: "/discord",
        bundle: "slate-discord.jsx",
        kind: "rich",
        editor: "slate-editor",
        // 3x and 2dd ignore the count; linewise p inserts a blank line;
        // redo does not reapply.
        knownFailures: ["3x", "2dd", "p", "u"],
    },
]
