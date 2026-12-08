import { createServer } from "http"
import { AddressInfo } from "net"
import { By, Key } from "selenium-webdriver"
import { Driver } from "selenium-webdriver/firefox"
import { getDriver, quitDrivers } from "./utils"

jest.setTimeout(40000)

const plainValue = "alpha,beta gamma\nsecond  line"
const richHtml = `<p>alpha,beta gamma</p><p>  second line</p><p>[one (two) three]</p><p></p><p>tail</p>`

const maps: Record<string, string> = {
    v: "mode editorvisual",
    d: "vim.operator_start d",
    y: "vim.operator_start y",
    e: "vim.motion word_end",
    E: "vim.motion big_word_end",
    ge: "vim.motion backward_word_end",
    gE: "vim.motion backward_big_word_end",
    "0": "vim.motion line_start",
    "^": "vim.motion line_first_nonblank",
    $: "vim.motion line_end",
    "%": "vim.motion matching_bracket",
    "{": "vim.motion previous_paragraph",
    "}": "vim.motion next_paragraph",
    gg: "vim.motion document_start",
    G: "vim.motion document_end",
    "<F9>": "vim.motion half_page_down",
    "<F10>": "vim.motion half_page_up",
    x: "vim.delete_under_caret",
    D: "vim.delete_to_line_end",
}

const server = createServer((_request, response) => {
    response.setHeader("Content-Type", "text/html; charset=utf-8")
    response.end(`<!doctype html>
        <textarea id="plain">${plainValue}</textarea>
        <div contenteditable="true" id="rich">${richHtml}</div>
        <script>
            window.caretOffset = id => {
                const editor = document.getElementById(id)
                const selection = document.getSelection()
                const anchor = selection.anchorNode
                const anchorOffset = selection.anchorOffset
                const focus = selection.focusNode
                const focusOffset = selection.focusOffset
                selection.setBaseAndExtent(editor, 0, focus, focusOffset)
                const result = selection.toString().length
                selection.setBaseAndExtent(anchor, anchorOffset, focus, focusOffset)
                return result
            }
        </script>`)
})
beforeAll(async () => {
    await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve))
})
afterAll(async () => {
    await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()))
})
afterEach(quitDrivers)

async function open(driver: Driver, id: string) {
    await driver.executeScript(`
        return (async () => {
            await tri.config.set("imaps", "<F8>", "mode input")
            for (const [key, command] of ${JSON.stringify(Object.entries(maps))})
                await tri.config.set("inputmaps", key, command)
            await tri.config.set("inputmodeblockunmapped", "true")
        })()
    `)
    await driver.get(`http://127.0.0.1:${(server.address() as AddressInfo).port}/`)
    await driver.findElement(By.id(id)).click()
    await driver.actions().sendKeys(Key.F8).perform()
}

async function plainCaret(driver: Driver) {
    return driver.executeScript<number>('return document.getElementById("plain").selectionStart')
}

async function richCaret(driver: Driver) {
    return driver.executeScript<number>('return window.caretOffset("rich")')
}

test("e and E stop at word and WORD ends", async () => {
    const driver = await getDriver()
    await open(driver, "plain")
    await driver.executeScript(`
        const editor = document.getElementById("plain")
        editor.value = "alpha beta gamma"
        editor.setSelectionRange(0, 0)
    `)
    await driver.actions().sendKeys("e").perform()
    expect(await plainCaret(driver)).toBe(5)
    await driver.actions().sendKeys("e").perform()
    expect(await plainCaret(driver)).toBe(10)
    await driver.executeScript(`
        const editor = document.getElementById("plain")
        editor.value = "alpha,beta gamma"
        editor.setSelectionRange(0, 0)
    `)
    await driver.actions().sendKeys("E").perform()
    expect(await plainCaret(driver)).toBe(10)
    await driver.executeScript(`
        const editor = document.getElementById("plain")
        editor.value = "alpha\\nbeta"
        editor.setSelectionRange(0, 0)
    `)
    await driver.actions().sendKeys("e").perform()
    expect(await plainCaret(driver)).toBe(5)
    await driver.actions().sendKeys("e").perform()
    expect(await plainCaret(driver)).toBe(10)
})

test("ge and gE move to previous word ends", async () => {
    const driver = await getDriver()
    await open(driver, "plain")
    await driver.executeScript(`
        const editor = document.getElementById("plain")
        editor.value = "one two three"
        editor.setSelectionRange(8, 8)
    `)
    await driver.actions().sendKeys("ge").perform()
    expect(await plainCaret(driver)).toBe(7)
    await driver.executeScript(`
        const editor = document.getElementById("plain")
        editor.value = "one two three"
        editor.setSelectionRange(8, 8)
    `)
    await driver.actions().sendKeys("gE").perform()
    expect(await plainCaret(driver)).toBe(7)
    await driver.executeScript(`
        const editor = document.getElementById("plain")
        editor.value = "alpha\\nbeta"
        editor.setSelectionRange(6, 6)
    `)
    await driver.actions().sendKeys("ge").perform()
    expect(await plainCaret(driver)).toBe(5)
})

test("0, ^ and $ move within the logical line", async () => {
    const driver = await getDriver()
    await open(driver, "plain")
    await driver.executeScript(`
        const editor = document.getElementById("plain")
        editor.setSelectionRange(editor.value.indexOf("second") + 3, editor.value.indexOf("second") + 3)
    `)
    await driver.actions().sendKeys("0").perform()
    expect(await plainCaret(driver)).toBe(plainValue.indexOf("second"))
    await driver.actions().sendKeys("^").perform()
    expect(await plainCaret(driver)).toBe(plainValue.indexOf("second"))
    await driver.actions().sendKeys("$").perform()
    expect(await plainCaret(driver)).toBe(plainValue.length)
})

test("first non-blank skips leading whitespace", async () => {
    const driver = await getDriver()
    await open(driver, "plain")
    await driver.executeScript(`
        const editor = document.getElementById("plain")
        editor.value = "  alpha beta"
        editor.setSelectionRange(5, 5)
    `)
    await driver.actions().sendKeys("^").perform()
    expect(await plainCaret(driver)).toBe(2)
    await driver.actions().sendKeys("0").perform()
    expect(await plainCaret(driver)).toBe(0)
})

test("% jumps to the matching bracket and includes it for operators", async () => {
    const driver = await getDriver()
    await open(driver, "plain")
    await driver.executeScript(`
        const editor = document.getElementById("plain")
        editor.value = "a (b (c) d) e"
        editor.setSelectionRange(2, 2)
    `)
    await driver.actions().sendKeys("%").perform()
    expect(await plainCaret(driver)).toBe(11)
    await driver.executeScript(`
        const editor = document.getElementById("plain")
        editor.value = "a (b (c) d) e"
        editor.setSelectionRange(2, 2)
    `)
    await driver.actions().sendKeys("d").perform()
    await driver.actions().sendKeys("%").perform()
    expect(await driver.findElement(By.id("plain")).getAttribute("value")).toBe("a  e")
})

test("% matches when the caret sits just after a bracket", async () => {
    const driver = await getDriver()
    await open(driver, "plain")
    await driver.executeScript(`
        const editor = document.getElementById("plain")
        editor.value = "a (b (c) d) e"
        editor.setSelectionRange(3, 3)
    `)
    await driver.actions().sendKeys("%").perform()
    expect(await plainCaret(driver)).toBe(11)
    await driver.executeScript(`
        const editor = document.getElementById("plain")
        editor.value = "a (b (c) d) e"
        editor.setSelectionRange(11, 11)
    `)
    await driver.actions().sendKeys("%").perform()
    expect(await plainCaret(driver)).toBe(2)
})

test("paragraph motions use blank lines in textareas", async () => {
    const driver = await getDriver()
    await open(driver, "plain")
    await driver.executeScript(`
        const editor = document.getElementById("plain")
        editor.value = "one\\n\\ntwo\\n\\nthree"
        editor.setSelectionRange(0, 0)
    `)
    await driver.actions().sendKeys("}").perform()
    expect(await plainCaret(driver)).toBe(5)
    await driver.actions().sendKeys("}").perform()
    expect(await plainCaret(driver)).toBe(10)
    await driver.actions().sendKeys("{").perform()
    expect(await plainCaret(driver)).toBe(5)
    await driver.actions().sendKeys("{").perform()
    expect(await plainCaret(driver)).toBe(0)
})

test("gg and G move to the start and end of the field", async () => {
    const driver = await getDriver()
    await open(driver, "plain")
    await driver.executeScript('document.getElementById("plain").setSelectionRange(7, 7)')
    await driver.actions().sendKeys("gg").perform()
    expect(await plainCaret(driver)).toBe(0)
    await driver.actions().sendKeys("G").perform()
    expect(await plainCaret(driver)).toBe(plainValue.length)
})

test("half-page motions move ten textarea lines", async () => {
    const driver = await getDriver()
    await open(driver, "plain")
    const value = Array.from({ length: 25 }, (_, i) => `line ${i}`).join("\n")
    await driver.executeScript(`
        const editor = document.getElementById("plain")
        editor.value = ${JSON.stringify(value)}
        editor.setSelectionRange(0, 0)
    `)
    await driver.actions().sendKeys(Key.F9).perform()
    expect(await plainCaret(driver)).toBe(value.indexOf("line 10"))
    await driver.actions().sendKeys(Key.F10).perform()
    expect(await plainCaret(driver)).toBe(0)
})

test("rich-text e, ^ and $ move the DOM caret without changing markup", async () => {
    const driver = await getDriver()
    await open(driver, "rich")
    const html = await driver.executeScript<string>('return document.getElementById("rich").innerHTML')
    await driver.executeScript(`
        const text = document.querySelector("#rich p").firstChild
        document.getSelection().setBaseAndExtent(text, 0, text, 0)
    `)
    await driver.actions().sendKeys("e").perform()
    expect(await richCaret(driver)).toBe(5)
    await driver.executeScript(`
        const text = document.querySelectorAll("#rich p")[1].firstChild
        document.getSelection().setBaseAndExtent(text, 5, text, 5)
    `)
    await driver.actions().sendKeys("^").perform()
    expect(await richCaret(driver)).toBe(18)
    await driver.actions().sendKeys("$").perform()
    expect(await richCaret(driver)).toBe(29)
    expect(await driver.executeScript<string>('return document.getElementById("rich").innerHTML')).toBe(html)
})

test("rich-text paragraph motions use top-level blocks", async () => {
    const driver = await getDriver()
    await open(driver, "rich")
    await driver.executeScript(`
        const text = document.querySelector("#rich p").firstChild
        document.getSelection().setBaseAndExtent(text, 0, text, 0)
    `)
    await driver.actions().sendKeys("}").perform()
    expect(await richCaret(driver)).toBe(18)
    await driver.actions().sendKeys("}").perform()
    expect(await richCaret(driver)).toBe(31)
    await driver.actions().sendKeys("{").perform()
    expect(await richCaret(driver)).toBe(18)
    await driver.actions().sendKeys("{").perform()
    expect(await richCaret(driver)).toBe(0)
    await driver.actions().sendKeys("G").perform()
    expect(await richCaret(driver)).toBe(54)
    await driver.actions().sendKeys("gg").perform()
    expect(await richCaret(driver)).toBe(0)
})

test("x and D delete without rewriting rich markup", async () => {
    const driver = await getDriver()
    await open(driver, "rich")
    await driver.executeScript(`
        const text = document.querySelector("#rich p").firstChild
        document.getSelection().setBaseAndExtent(text, 0, text, 0)
    `)
    await driver.actions().sendKeys("x").perform()
    expect(await driver.executeScript<string>('return document.querySelector("#rich p").textContent')).toBe("lpha,beta gamma")
    await driver.actions().sendKeys("D").perform()
    expect(await driver.executeScript<string>('return document.querySelector("#rich p").textContent')).toBe("")
})

test("dd removes a line in textareas and rich text", async () => {
    const driver = await getDriver()
    await open(driver, "plain")
    await driver.executeScript(`
        const editor = document.getElementById("plain")
        editor.value = "one\\ntwo\\nthree"
        editor.setSelectionRange(4, 4)
    `)
    await driver.actions().sendKeys("d").perform()
    await driver.actions().sendKeys("d").perform()
    expect(await driver.findElement(By.id("plain")).getAttribute("value")).toBe("one\nthree")

    await driver.executeScript(`
        const editor = document.getElementById("plain")
        editor.value = "one\\ntwo"
        editor.setSelectionRange(4, 4)
    `)
    await driver.actions().sendKeys("d").perform()
    await driver.actions().sendKeys("d").perform()
    expect(await driver.findElement(By.id("plain")).getAttribute("value")).toBe("one")

    await driver.findElement(By.id("rich")).click()
    await driver.actions().sendKeys(Key.F8).perform()
    await driver.executeScript(`
        const text = document.querySelectorAll("#rich p")[2].firstChild
        document.getSelection().setBaseAndExtent(text, 0, text, 0)
    `)
    await driver.actions().sendKeys("d").perform()
    await driver.actions().sendKeys("d").perform()
    expect(await driver.executeScript<string>('return [...document.querySelectorAll("#rich p")].map(p => p.textContent).join("|")'))
        .toBe("alpha,beta gamma|  second line||tail")

    await driver.executeScript(`
        const text = document.querySelector("#rich p").firstChild
        document.getSelection().setBaseAndExtent(text, 0, text, 0)
    `)
    await driver.actions().sendKeys("d").perform()
    await driver.actions().sendKeys("d").perform()
    expect(await driver.executeScript<string>('return [...document.querySelectorAll("#rich p")].map(p => p.textContent).join("|")'))
        .toBe("second line||tail")
})

test("visual e and operator de use the new word-end motion", async () => {
    const driver = await getDriver()
    await open(driver, "plain")
    await driver.executeScript(`
        const editor = document.getElementById("plain")
        editor.value = "alpha beta"
        editor.setSelectionRange(0, 0)
    `)
    await driver.actions().sendKeys("v").perform()
    await driver.actions().sendKeys("e").perform()
    expect(await driver.executeScript<string>('return document.getElementById("plain").value.slice(document.getElementById("plain").selectionStart, document.getElementById("plain").selectionEnd)')).toBe("alpha")
    await driver.actions().sendKeys(Key.ESCAPE).perform()
    await driver.executeScript('document.getElementById("plain").setSelectionRange(0, 0)')
    await driver.actions().sendKeys("d").perform()
    await driver.actions().sendKeys("e").perform()
    expect(await driver.findElement(By.id("plain")).getAttribute("value")).toBe(" beta")
})
