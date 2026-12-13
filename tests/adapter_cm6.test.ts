/// <reference types="jest" />
/** The CM6 adapter against the shared conformance suite, over the page-realm
 * view double. */
import { CM6Adapter } from "../src/editor/cm6"
import { lineStarts, offsetAt, pointAt } from "../src/editor/textdoc"
import { makeFakeCM6 } from "./cm6_fixture"
import { runAdapterConformance } from "./adapter_conformance"

runAdapterConformance({
    name: "CM6Adapter",
    capabilities: {
        multiline: true,
        linewise: true,
        search: true,
        indent: false,
        softLine: false,
        history: "editor",
    },
    create(lines, caret, head) {
        const fake = makeFakeCM6()
        const starts = lineStarts(lines)
        fake.reset(
            lines.join("\n"),
            offsetAt(lines, starts, caret),
            offsetAt(lines, starts, head ?? caret),
        )
        const adapter = CM6Adapter.for(fake.content)
        if (!adapter) throw new Error("CM6 fixture did not resolve")
        return {
            adapter,
            lines: () => fake.text.split("\n"),
            caret: () => {
                const current = fake.text.split("\n")
                return pointAt(
                    current,
                    lineStarts(current),
                    fake.head,
                )
            },
        }
    },
})
