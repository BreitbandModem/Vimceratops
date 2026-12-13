/// <reference types="jest" />
import { FakeAdapter } from "../src/editor/testing/fake"
import { runAdapterConformance } from "./adapter_conformance"

runAdapterConformance({
    name: "FakeAdapter",
    capabilities: {
        multiline: true,
        linewise: true,
        search: true,
        indent: true,
        softLine: false,
        history: "editor",
    },
    create(lines, caret, head) {
        const adapter = new FakeAdapter(lines, caret, head)
        return {
            adapter,
            lines: () => adapter.lines.slice(),
            caret: () => ({ ...adapter.caret }),
        }
    },
})
