/// <reference types="jest" />
/** The CM5 adapter against the shared conformance suite, over the fake CM5
 * instance exposed through the wrapper's `CodeMirror` expando. */
import { CM5Adapter } from "../src/editor/cm5"
import { lineStarts, offsetAt, pointAt } from "../src/editor/textdoc"
import { makeFakeCM5 } from "./cm5_fixture"
import { runAdapterConformance } from "./adapter_conformance"

runAdapterConformance({
    name: "CM5Adapter",
    capabilities: {
        multiline: true,
        linewise: true,
        search: true,
        indent: false,
        softLine: false,
        history: "editor",
    },
    create(lines, caret, head) {
        const fake = makeFakeCM5()
        const starts = lineStarts(lines)
        fake.reset(
            lines.join("\n"),
            offsetAt(lines, starts, caret),
            offsetAt(lines, starts, head ?? caret),
        )
        const adapter = CM5Adapter.for(fake.input)
        if (!adapter) throw new Error("CM5 fixture did not resolve")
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
