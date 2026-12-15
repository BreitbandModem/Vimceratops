/// <reference types="jest" />
/** The Jira live probe's DOM oracle against a ProseMirror-shaped page:
 * block text, soft breaks, inline code, smart quotes, trailing breaks and
 * caret/selection offsets must match the extension's line model. */
import { readFileSync } from "fs"
import { join } from "path"

const probe = readFileSync(
    join(__dirname, "..", "e2e", "live", "jira_probe.js"),
    "utf8",
)

function installJiraDom(): void {
    document.body.innerHTML = `
        <div class="ProseMirror" contenteditable="true">
            <p>alpha <span class="code" spellcheck="false">beta</span> gamma<br class="ProseMirror-trailingBreak"></p>
            <p><br class="ProseMirror-trailingBreak"></p>
            <h2>say “quoted” end</h2>
            <p>one<br>two</p>
            <ul><li><p>item</p></li></ul>
        </div>`
    delete (window as any).__vimLive
    new Function(probe)()
}

function live(): any {
    return (window as any).__vimLive
}

afterEach(() => {
    document.getSelection()?.removeAllRanges()
    document.body.innerHTML = ""
    delete (window as any).__vimLive
})

test("reads Jira ProseMirror blocks, code marks, breaks and smart quotes", () => {
    installJiraDom()
    expect(live().ready).toBe(true)
    expect(live().docText()).toBe(
        "alpha `beta` gamma\n\nsay \"quoted\" end\none\ntwo\nitem",
    )
    expect(live().blockCount()).toBe(5)
    expect(JSON.parse(live().docJSON()).map((block: any) => block.depth))
        .toEqual([0, 0, 0, 0, 1])
})

test("maps caret placement and selection ranges through virtual code backticks", () => {
    installJiraDom()
    expect(live().placeAt("beta", 1)).toBe(true)
    expect(live().caret()).toBe("alpha `beta` gamma".indexOf("beta") + 1)
    expect(live().selectRange("beta")).toBe(true)
    expect(live().range()).toEqual({
        anchor: "alpha `beta` gamma".indexOf("beta"),
        focus: "alpha `beta` gamma".indexOf("beta") + 4,
        text: "beta",
    })
    expect(live().placeAt("two")).toBe(true)
    expect(live().caret()).toBe(
        live().docText().indexOf("two"),
    )
})

test("selects the whole document and focuses individual blocks", () => {
    installJiraDom()
    expect(live().selectAll()).toBe(true)
    expect(live().range().text).toBe(live().docText())
    expect(live().focusStart()).toBe(true)
    expect(live().caret()).toBe(0)
    expect(live().focusBlock(1, 0)).toBe(true)
    const secondLine = "alpha `beta` gamma\n".length
    expect(live().caret()).toBe(secondLine)
    expect(live().debug()).toContain("\"blocks\":5")
})
