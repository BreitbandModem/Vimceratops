import { readFileSync } from "fs"
import { join } from "path"
import type { LiveSiteProfile } from "./profile"

const probe = readFileSync(join(__dirname, "codemirror6_probe.js"), "utf8")

/** The public CodeMirror 6 playground: the homepage exposes its EditorView
 * on `window.view`. No login or navigation prompt is needed, so this profile
 * runs unattended (use `--headless`). The probe reads `view.state` directly,
 * exercising the same model channel as the extension's CM6 page bridge. */
export const codemirror6Profile: LiveSiteProfile = {
    id: "cm6",
    name: "CodeMirror 6 playground",
    url: "https://codemirror.net/",
    public: true,
    resetMode: "probe",
    kind: "code",
    focus: "#editor .cm-content",
    ready: "#editor .cm-editor",
    settleMs: 20,
    caretWaitMs: 1000,
    timeoutMs: 8000,
    probe,
}
