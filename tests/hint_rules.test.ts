/** Convert hint rules into the safe Tridactyl argument subset. */

import { hintArgsFor, hintArgsForRule } from "../src/hint_rules"

test("a selector alone becomes -c with JavaScript hints disabled", () => {
    expect(hintArgsForRule({ pattern: "x", selector: ".toolbar" })).toEqual([
        "-c",
        ".toolbar",
        "-J",
    ])
})

test("includeDefaultHintables selects -C and keeps JavaScript hints", () => {
    expect(
        hintArgsForRule({
            pattern: "x",
            selector: ".toolbar",
            includeDefaultHintables: true,
        }),
    ).toEqual(["-C", ".toolbar"])
})

test("excludeSelector and textFilter are included", () => {
    expect(
        hintArgsForRule({
            pattern: "x",
            excludeSelector: ".ignored",
            textFilter: "Edit",
        }),
    ).toEqual(["-x", ".ignored", "-f", "Edit"])
})

test("all fields compose in a stable order", () => {
    expect(
        hintArgsForRule({
            pattern: "x",
            selector: ".toolbar",
            excludeSelector: ".ignored",
            textFilter: "Edit",
            includeDefaultHintables: true,
        }),
    ).toEqual([
        "-C",
        ".toolbar",
        "-x",
        ".ignored",
        "-f",
        "Edit",
    ])
})

test("no rule or a no-op rule produces a plain hint", () => {
    expect(hintArgsForRule(null)).toEqual([])
    expect(hintArgsForRule({ pattern: "x" })).toEqual([])
})

test("hintArgsFor uses the first matching rule", () => {
    const rules = [
        { pattern: "*.example.com", selector: ".generic" },
        { pattern: "docs.example.com", selector: ".docs" },
    ]
    expect(hintArgsFor("docs.example.com", rules)).toEqual([
        "-c",
        ".generic",
        "-J",
    ])
    expect(hintArgsFor("other.com", rules)).toEqual([])
})
