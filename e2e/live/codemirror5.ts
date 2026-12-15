import { readFileSync } from "fs"
import { join } from "path"
import type { LiveSiteProfile } from "./profile"

const probe = readFileSync(join(__dirname, "codemirror5_probe.js"), "utf8")

/** The public CodeMirror 5 homepage demo. CM5 exposes its instance on the
 * rendered `.CodeMirror` wrapper as `wrapper.CodeMirror`; the probe uses that
 * channel, matching the extension's CM5 page bridge. No login or navigation
 * prompt is needed, so this profile runs unattended (use `--headless`). */
export const codemirror5Profile: LiveSiteProfile = {
    id: "cm5",
    name: "CodeMirror 5 playground",
    url: "https://codemirror.net/5/",
    public: true,
    resetMode: "probe",
    kind: "code",
    // Click a rendered line: the centre of the wrapper can land below the
    // text, where CM5 does not start a selection or focus its input.
    focus: ".CodeMirror .CodeMirror-line",
    ready: ".CodeMirror",
    settleMs: 20,
    caretWaitMs: 1000,
    timeoutMs: 8000,
    probe,
}
