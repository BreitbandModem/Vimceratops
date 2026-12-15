import { readFileSync } from "fs"
import { join } from "path"
import type { LiveSiteProfile } from "./profile"

const probe = readFileSync(join(__dirname, "notion_probe.js"), "utf8")

/** Notion's live profile: a block-shaped contenteditable editor. The DOM
 * probe mirrors the extension's Notion policy view of blocks/leaves; the
 * Notion sandbox is the same shape for local probe development. */
export const notionProfile: LiveSiteProfile = {
    id: "notion",
    name: "Notion",
    url: "https://www.notion.so/",
    kind: "block",
    supports: [
        "multiline", "brackets", "history",
        "selectionDirection", "wrapping",
    ],
    // Scope to the page body: a bare `[data-content-editable-leaf]` also
    // matches Notion's page title, which sits above `.notion-page-content`.
    focus:
        '.notion-page-content [data-content-editable-leaf="true"]' +
        ':not([aria-roledescription="page title"])' +
        ':not([placeholder="New page"])' +
        ':not([placeholder="Untitled"]), ' +
        '.notion-page-content [data-block-id] [contenteditable="true"]' +
        ':not([aria-roledescription="page title"])' +
        ':not([placeholder="New page"])' +
        ':not([placeholder="Untitled"])',
    title:
        '[aria-roledescription="page title"], ' +
        '[placeholder="New page"], [placeholder="Untitled"]',
    ready: ".notion-page-content",
    settleMs: 150,
    caretWaitMs: 1500,
    timeoutMs: 8000,
    probe,
    knownDeviations: {
        "operator-text-objects":
            "Notion inline code is a formatting mark, not literal backticks: " +
            "di` removes the emptied code format, leaving `say  end` instead " +
            "of the literal-backtick fixture result `say `` end`.",
    },
}
