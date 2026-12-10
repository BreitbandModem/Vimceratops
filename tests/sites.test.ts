import { blockCaret } from "../src/vim/dom"
import {
    dispatchPreferredSiteKey,
    dispatchSiteBoundaryKey,
    dispatchSiteKey,
    openLineNewlineFor,
    siteDeleteLine,
    siteInsertText,
    siteKeyOnly,
    siteMotionTarget,
    siteOpenLine,
    sitePolicies,
    sitePolicy,
    siteReplaceText,
} from "../src/vim/sites"
import { resetSettings, settings } from "../src/settings"

function docsMirror(): { frame: HTMLIFrameElement; mirror: HTMLElement } {
    const frame = document.createElement("iframe")
    frame.className = "docs-texteventtarget-iframe"
    document.body.append(frame)
    const doc = frame.contentDocument
    doc.body.innerHTML =
        '<div contenteditable="true" id="mirror"><p>alpha beta</p></div>'
    return { frame, mirror: doc.getElementById("mirror") }
}

function notionBlocks(): HTMLElement[] {
    document.body.innerHTML = `
        <div data-block-id="a"><div contenteditable="true" data-content-editable-leaf="true">one</div></div>
        <div data-block-id="b"><div contenteditable="true" data-content-editable-leaf="true">two two</div></div>
        <div data-block-id="c"><div contenteditable="true" data-content-editable-leaf="true">three</div></div>`
    const blocks = Array.from(
        document.querySelectorAll<HTMLElement>('[data-content-editable-leaf="true"]'),
    )
    for (const block of blocks)
        Object.defineProperty(block, "isContentEditable", { value: true })
    return blocks
}

function caretAt(node: Node, offset: number) {
    const range = document.createRange()
    range.setStart(node, offset)
    range.collapse(true)
    const selection = document.getSelection()
    selection.removeAllRanges()
    selection.addRange(range)
}

afterEach(() => {
    document.getSelection()?.removeAllRanges()
    document.body.innerHTML = ""
})

describe("site policies", () => {
    test("recognises the Docs accessibility frame from inside the frame", () => {
        const { mirror } = docsMirror()
        expect(sitePolicy(mirror)?.id).toBe("docs")
        expect(siteKeyOnly(mirror)).toBe(true)
    })

    test("recognises Jira by its Atlassian host and ProseMirror editor", () => {
        const jira = sitePolicies.find(policy => policy.id === "jira")
        const editor = {
            isContentEditable: true,
            closest: () => ({}),
            ownerDocument: {
                defaultView: {
                    location: { hostname: "example.atlassian.net" },
                },
            },
        } as unknown as HTMLElement
        expect(jira?.match(editor)).toBe(true)
        // Jira follows the global open-line newline; the editor splits blocks
        // with Enter, but soft o/O is the safer default everywhere.
        expect(jira?.openLineNewline).toBeUndefined()
        editor.ownerDocument.defaultView.location.hostname = "example.com"
        expect(jira?.match(editor)).toBe(false)
    })

    test("Jira history uses its own Ctrl+Z and Ctrl+Y keys", () => {
        const jira = sitePolicies.find(policy => policy.id === "jira")
        document.body.innerHTML =
            '<div contenteditable="true" class="ProseMirror" id="jira"></div>'
        const editor = document.getElementById("jira")
        const events: KeyboardEvent[] = []
        editor.addEventListener("keydown", event => {
            events.push(event as KeyboardEvent)
            if (event.key === "z" || event.key === "y")
                event.preventDefault()
        })
        // ProseMirror's keymap owns both: native execCommand reports false
        // and changes nothing.
        expect(jira?.history?.(editor, "undo")).toBe(true)
        expect(jira?.history?.(editor, "redo")).toBe(true)
        const undo = events.find(event => event.key === "z")
        expect(undo?.ctrlKey).toBe(true)
        expect(undo?.keyCode).toBe(90)
        const redo = events.find(event => event.key === "y")
        expect(redo?.ctrlKey).toBe(true)
        expect(redo?.keyCode).toBe(89)
    })

    test("recognises Ace's hidden textarea and removes lines with Ctrl+D", async () => {
        document.body.innerHTML =
            '<div class="ace_editor"><textarea id="ace"></textarea></div>'
        const editor = document.getElementById("ace") as HTMLTextAreaElement
        editor.value = "alpha\n\n"
        editor.focus()
        editor.setSelectionRange(0, 0)
        const events: KeyboardEvent[] = []
        editor.addEventListener("keydown", event => {
            if (event.key !== "d" || !event.ctrlKey) return
            events.push(event as KeyboardEvent)
            event.preventDefault()
            editor.value = "beta\n\n"
        })
        expect(sitePolicy(editor)?.id).toBe("ace")
        expect(siteKeyOnly(editor)).toBe(true)
        await expect(siteDeleteLine(editor)).resolves.toBe(true)
        expect(events).toHaveLength(1)
        const plain = document.createElement("textarea")
        document.body.append(plain)
        expect(sitePolicy(plain)).toBeNull()
        expect(siteDeleteLine(plain)).toBeNull()
    })

    test("leaves ordinary fields on the DOM path", () => {
        document.body.innerHTML = '<textarea id="plain"></textarea>'
        const plain = document.getElementById("plain")
        expect(sitePolicy(plain)).toBeNull()
        expect(siteKeyOnly(plain)).toBe(false)
    })

    test("site edit hooks are only used by the policy that declares them", () => {
        document.body.innerHTML = '<textarea id="plain"></textarea>'
        const plain = document.getElementById("plain")
        expect(siteInsertText(plain, "x")).toBeNull()
        expect(siteReplaceText(plain, "x")).toBeNull()
        expect(siteOpenLine(plain, false)).toBeNull()
        expect(siteDeleteLine(plain)).toBeNull()

        const [, block] = notionBlocks()
        // Notion has its own line-delete hook, but no Docs-style insert or
        // replace channel.
        expect(siteInsertText(block, "x")).toBeNull()
        expect(siteReplaceText(block, "x")).toBeNull()
        expect(siteOpenLine(block, false)).toBeNull()
        expect(siteDeleteLine(block)).not.toBeNull()
    })

    test("resolves Notion units from the selection, not activeElement", () => {
        const [, second] = notionBlocks()
        caretAt(second.firstChild, 3)
        // The active element is deliberately unrelated, as Notion's overlays
        // can be while the caret is still live in a block.
        document.body.setAttribute("tabindex", "-1")
        ;(document.body as HTMLElement).focus()
        const model = blockCaret(second)
        expect(model?.textOffset).toBe(3)
        expect(siteMotionTarget(second, model, "document_end")?.block)
            .toBe(document.querySelectorAll('[data-content-editable-leaf="true"]')[2])
    })

    test("walks paragraphs and document edges across rendered blocks", () => {
        const [first, second, third] = notionBlocks()
        caretAt(first.firstChild, 1)
        const firstModel = blockCaret(first)
        const next = siteMotionTarget(first, firstModel, "next_paragraph")
        expect(next?.block).toBe(second)
        expect(next?.offset).toBe(0)
        expect(siteMotionTarget(first, firstModel, "document_start")).toBeNull()
        const end = siteMotionTarget(first, firstModel, "document_end")
        expect(end?.block).toBe(third)
        expect(end?.offset).toBe(5)

        caretAt(second.firstChild, 0)
        const secondModel = blockCaret(second)
        const previous = siteMotionTarget(second, secondModel, "previous_paragraph")
        expect(previous?.block).toBe(first)
        expect(previous?.offset).toBe(0)
        const start = siteMotionTarget(second, secondModel, "document_start")
        expect(start?.block).toBe(first)
        expect(start?.offset).toBe(0)

        caretAt(third.firstChild, 2)
        const thirdModel = blockCaret(third)
        expect(siteMotionTarget(third, thirdModel, "next_paragraph")).toBeNull()
        expect(siteMotionTarget(third, thirdModel, "document_end")).toBeNull()
    })

    test("boundary keys target the selection element with a full event shape", () => {
        const [, second] = notionBlocks()
        caretAt(second.firstChild, 3)
        const events: KeyboardEvent[] = []
        second.addEventListener("keydown", event => {
            events.push(event as KeyboardEvent)
            event.preventDefault()
        })
        expect(dispatchSiteBoundaryKey(second, "forward")).toBe(true)
        expect(events).toHaveLength(1)
        expect(events[0].key).toBe("ArrowDown")
        expect(events[0].keyCode).toBe(40)
        expect(events[0].which).toBe(40)
        expect(events[0].view).toBe(window)
        expect(events[0].composed).toBe(true)
    })

    test("Docs prefers its own caret for document edges", () => {
        const { mirror } = docsMirror()
        const events: KeyboardEvent[] = []
        mirror.addEventListener("keydown", event => {
            events.push(event as KeyboardEvent)
            event.preventDefault()
        })
        expect(dispatchPreferredSiteKey(mirror, "document_end")).toBe(true)
        const main = events.find(event => event.key !== "Control")
        expect(main?.key).toBe("End")
        expect(main?.ctrlKey).toBe(true)
        expect(dispatchPreferredSiteKey(mirror, "line_end")).toBe(false)
    })

    test("semantic keys use the generic table and declarations", () => {
        const { mirror } = docsMirror()
        const events: KeyboardEvent[] = []
        mirror.addEventListener("keydown", event => {
            events.push(event as KeyboardEvent)
            event.preventDefault()
        })
        expect(dispatchSiteKey(mirror, "forward_word")).toBe(true)
        expect(events.filter(event => event.key !== "Control")
            .map(event => `${event.key}:${event.ctrlKey}`))
            .toEqual(["ArrowRight:true"])
    })
})

describe("open-line newline resolution", () => {
    afterEach(() => resetSettings())

    test("uses the global default, a built-in policy, then a site rule", () => {
        const editor = document.createElement("div")
        editor.setAttribute("contenteditable", "true")
        document.body.append(editor)

        expect(openLineNewlineFor(editor)).toBe("soft")
        settings.openLineNewline = "paragraph"
        expect(openLineNewlineFor(editor)).toBe("paragraph")

        settings.sites = [
            { pattern: "localhost", enabled: true, openLineNewline: "soft" },
        ]
        expect(openLineNewlineFor(editor)).toBe("soft")
    })
})
