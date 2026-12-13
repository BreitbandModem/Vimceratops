/// <reference types="jest" />
import { buildKeymap } from "../src/keymap"
import { MinimalKey } from "../src/keys"
import {
    parseKey,
    ParserMaps,
    ParserSettings,
    ParserState,
} from "../src/shell/parser"

const settings: ParserSettings = {
    blockUnmapped: true,
    escapeReleases: true,
    insertEscapeKey: "Escape",
}

const maps: ParserMaps = {
    insertMap: buildKeymap({ "<F8>": "mode normal" }),
    modeMaps: {
        normal: buildKeymap({
            l: "vim.forward_char",
            gg: "vim.motion document_start",
            "<C-u>": "vim.motion half_page_up",
        }),
        visual: buildKeymap({
            l: "vim.visual_forward_char",
            d: "vim.visual_delete",
        }),
        visualline: buildKeymap({
            j: "vim.visual_line_next",
        }),
        operator: buildKeymap({
            w: "vim.operator_apply w",
        }),
    },
}

function state(mode: ParserState["mode"] = "normal"): ParserState {
    return { mode, count: "", pendingKeys: [] }
}

function key(name: string, options: Record<string, unknown> = {}): MinimalKey {
    return new MinimalKey(name, options)
}

describe("parser", () => {
    test("a count is shown, then handed to the command", () => {
        const first = parseKey(state(), key("3"), settings, maps)
        expect(first.action).toEqual({ type: "count" })
        expect(first.next.count).toBe("3")
        expect(first.suffix).toBe("3")
        expect(first.swallow).toBe(true)

        const second = parseKey(first.next, key("l"), settings, maps)
        expect(second.action).toEqual({
            type: "dispatch",
            command: "vim.forward_char",
            count: 3,
        })
        expect(second.next).toEqual(state())
    })

    test("a count is capped at Vim's 1000", () => {
        let current = state()
        for (const digit of "9999")
            current = parseKey(current, key(digit), settings, maps).next
        const result = parseKey(current, key("l"), settings, maps)
        expect(result.action).toEqual({
            type: "dispatch",
            command: "vim.forward_char",
            count: 1000,
        })
    })

    test("a prefix waits for the next key", () => {
        const first = parseKey(state(), key("g"), settings, maps)
        expect(first.action).toEqual({ type: "pending" })
        expect(first.next.pendingKeys).toEqual(["g"])
        expect(first.swallow).toBe(true)

        const second = parseKey(first.next, key("g"), settings, maps)
        expect(second.action).toEqual({
            type: "dispatch",
            command: "vim.motion document_start",
            count: 1,
        })
    })

    test("Escape drops a pending sequence instead of releasing", () => {
        const pending = parseKey(state(), key("g"), settings, maps).next
        const result = parseKey(pending, key("Escape"), settings, maps)
        expect(result.action).toEqual({ type: "reset" })
        expect(result.next).toEqual(state())
    })

    test("Escape releases only when the setting allows it", () => {
        expect(parseKey(state(), key("Escape"), settings, maps).action)
            .toEqual({ type: "release" })
        expect(parseKey(state(), key("Escape"), {
            ...settings,
            escapeReleases: false,
        }, maps).action).toEqual({ type: "swallow" })
    })

    test("an unmapped printable key is swallowed in normal mode by default", () => {
        const result = parseKey(state(), key("z"), settings, maps)
        expect(result.action).toEqual({ type: "swallow" })
        expect(result.swallow).toBe(true)
        expect(parseKey(state(), key("z"), {
            ...settings,
            blockUnmapped: false,
        }, maps).action).toEqual({ type: "pass" })
    })

    test("navigation keys still reach the page", () => {
        for (const name of ["ArrowLeft", "PageDown", "Tab"]) {
            const result = parseKey(state(), key(name), settings, maps)
            expect(result.action).toEqual({ type: "pass" })
            expect(result.swallow).toBe(false)
        }
    })

    test("visual mode swallows editing keys but passes navigation", () => {
        expect(parseKey(state("visual"), key("z"), settings, maps).swallow)
            .toBe(true)
        expect(parseKey(state("visual"), key("ArrowLeft"), settings, maps)
            .action).toEqual({ type: "pass" })
    })

    test("an unmatched operator key cancels the operator", () => {
        const printed = parseKey(state("operator"), key("z"), settings, maps)
        expect(printed.action).toEqual({ type: "operator-cancel" })
        expect(printed.swallow).toBe(true)

        const navigation = parseKey(
            state("operator"),
            key("ArrowLeft"),
            settings,
            maps,
        )
        expect(navigation.action).toEqual({ type: "operator-cancel" })
        expect(navigation.swallow).toBe(false)
    })

    test("char capture applies a printable key and cancels anything else", () => {
        const applied = parseKey(state("char"), key("x"), settings, maps)
        expect(applied.action).toEqual({ type: "char", code: "x".codePointAt(0) })
        expect(applied.swallow).toBe(true)

        expect(parseKey(state("char"), key("Escape"), settings, maps).action)
            .toEqual({ type: "char-cancel" })
        expect(parseKey(state("char"), key("Shift"), settings, maps).action)
            .toEqual({ type: "pass" })
        expect(parseKey(state("char"), key("x", { repeat: true }), settings, maps)
            .action).toEqual({ type: "pass" })
    })

    test("insert mode's escape enters normal, and can be remapped", () => {
        expect(parseKey(state("insert"), key("Escape"), settings, maps).action)
            .toEqual({ type: "insert-escape" })
        expect(parseKey(state("insert"), key("[", { ctrlKey: true }), settings, maps)
            .action).toEqual({ type: "insert-escape" })

        const remapped = { ...settings, insertEscapeKey: "j" }
        expect(parseKey(state("insert"), key("j"), remapped, maps).action)
            .toEqual({ type: "insert-escape" })
        expect(parseKey(state("insert"), key("Escape"), remapped, maps).action)
            .toEqual({ type: "pass" })
    })

    test("insert maps dispatch and plain Enter offers the soft-line hook", () => {
        expect(parseKey(state("insert"), key("F8"), settings, maps).action)
            .toEqual({ type: "dispatch", command: "mode normal", count: 1 })
        expect(parseKey(state("insert"), key("Enter"), settings, maps).action)
            .toEqual({ type: "insert-enter" })
        expect(parseKey(state("insert"), key("Enter", { shiftKey: true }), settings, maps)
            .action).toEqual({ type: "pass" })
    })

    test("modified keys use their canonical tokens", () => {
        expect(parseKey(state(), key("u", { ctrlKey: true }), settings, maps)
            .action).toEqual({
                type: "dispatch",
                command: "vim.motion half_page_up",
                count: 1,
            })
    })
})
