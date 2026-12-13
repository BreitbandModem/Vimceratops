/// <reference types="jest" />
/** The Ace adapter against the shared conformance suite, over the
 * page-realm session double. */
import { AceAdapter } from "../src/editor/ace"
import { lineStarts, offsetAt, pointAt } from "../src/editor/textdoc"
import { AceSurface } from "../src/vim/surface/drivers/ace"
import { makeFakeAce } from "./ace_fixture"
import { runAdapterConformance } from "./adapter_conformance"

runAdapterConformance({
    name: "AceAdapter",
    capabilities: {
        multiline: true,
        linewise: true,
        search: true,
        indent: false,
        softLine: false,
        history: "editor",
    },
    // The page-realm double has no undo manager; the sandbox matrix owns it.
    undo: false,
    create(lines, caret, head) {
        const fake = makeFakeAce()
        fake.text = lines.join("\n")
        const starts = lineStarts(lines)
        fake.anchor = offsetAt(lines, starts, caret)
        fake.head = offsetAt(lines, starts, head ?? caret)
        fake.backwards = fake.head < fake.anchor
        const surface = new AceSurface(
            fake.element,
            fake.container,
            window as Window & typeof globalThis,
        )
        const adapter = new AceAdapter(surface)
        return {
            adapter,
            lines: () => fake.text.split("\n"),
            caret: () => {
                const current = fake.text.split("\n")
                return pointAt(current, lineStarts(current), fake.head)
            },
        }
    },
})
