import { readFileSync } from "fs"
import { join } from "path"
import { jiraLiveCases } from "./jira_cases"
import type { LiveSiteProfile } from "./profile"

const probe = readFileSync(join(__dirname, "jira_probe.js"), "utf8")

/** Jira Cloud's live profile: the issue description/comment editor is a
 * ProseMirror contenteditable with Jira's ADF schema and input rules
 * (inline code, smart quotes). The Jira sandbox is the same shape for local
 * probe development. */
export const jiraProfile: LiveSiteProfile = {
    id: "jira",
    name: "Jira",
    url: "https://id.atlassian.com/login",
    kind: "rich",
    supports: [
        "multiline", "brackets", "history",
        "selectionDirection", "wrapping",
    ],
    focus: '.ProseMirror[contenteditable="true"]',
    // Jira's editor lives in a dialog that is not open at the saved page
    // URL, so restore only needs to prove the authenticated app page loaded.
    ready: "body",
    settleMs: 120,
    caretWaitMs: 1500,
    timeoutMs: 8000,
    probe,
    cases: jiraLiveCases,
    knownDeviations: {
        "operator-text-objects":
            "Jira's backtick input rule renders inline code as a " +
            "<span class=\"code\"> mark without literal backticks: " +
            "di` removes the emptied code mark, leaving `say  end` instead " +
            "of the literal-backtick fixture result `say `` end`.",
    },
}
