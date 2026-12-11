import { createServer } from "http"
import { AddressInfo } from "net"
import { By, Key } from "selenium-webdriver"
import { Driver } from "selenium-webdriver/firefox"
import { getDriver, quitDrivers } from "./utils"

jest.setTimeout(35000)

const tallRows = Array.from({ length: 400 }, (_, i) =>
    `<div style="height:80px">row ${i} text</div>`).join("")

const server = createServer((_request, response) => {
    response.setHeader("Content-Type", "text/html")
    response.end(`<!doctype html><div contenteditable="true" id="rich"><div><strong>abc</strong></div><div><em>def</em></div></div><textarea id="plain"></textarea><div contenteditable="true" id="tall">${tallRows}</div>`)
})

beforeAll(async () => {
    await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve))
})
afterAll(async () => {
    await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()))
})
afterEach(quitDrivers)

async function openInput(driver: Driver) {
    await driver.executeScript(`
        return (async () => {
            await tri.config.set("imaps", "<F8>", "mode input")
            for (const [key, command] of Object.entries({
                h: "vim.backward_char", j: "vim.next_line",
                k: "vim.previous_line", l: "vim.forward_char",
                w: "vim.forward_word", b: "vim.backward_word",
                gg: "vim.motion document_start", G: "vim.motion document_end",
                "<C-d>": "vim.motion half_page_down",
                "<C-u>": "vim.motion half_page_up",
            })) await tri.config.set("inputmaps", key, command)
        })()
    `)
    await driver.get(`http://127.0.0.1:${(server.address() as AddressInfo).port}/`)
}

test("hjkl move in a rich-text field without replacing its markup", async () => {
    const driver = await getDriver()
    await openInput(driver)
    await driver.findElement(By.id("rich")).click()
    await driver.actions().sendKeys(Key.F8).perform()
    const html = await driver.executeScript<string>(`
        const editor = document.getElementById("rich")
        const text = editor.querySelector("strong").firstChild
        document.getSelection().setBaseAndExtent(text, 1, text, 1)
        return editor.innerHTML
    `)
    const pos = () => driver.executeScript<number>(`
        const editor = document.getElementById("rich")
        const selection = document.getSelection()
        const node = selection.anchorNode, offset = selection.anchorOffset
        selection.setBaseAndExtent(editor, 0, node, offset)
        const position = selection.toString().length
        selection.setBaseAndExtent(node, offset, node, offset)
        return position
    `)
    await driver.actions().sendKeys("h").perform()
    expect(await pos()).toBe(0)
    await driver.actions().sendKeys("l").perform()
    expect(await pos()).toBe(1)
    await driver.actions().sendKeys("j").perform()
    expect(await driver.executeScript<string>('return document.getElementById("rich").innerHTML')).toBe(html)
    expect(await pos()).toBe(5)
    await driver.actions().sendKeys("k").perform()
    expect(await driver.executeScript<string>('return document.getElementById("rich").innerHTML')).toBe(html)
    expect(await pos()).toBe(1)
})

test("w and b move between word starts, without changing text", async () => {
    const driver = await getDriver()
    await openInput(driver)
    await driver.findElement(By.id("plain")).click()
    await driver.actions().sendKeys(Key.F8).perform()
    await driver.executeScript(`
        const editor = document.getElementById("plain")
        editor.value = "one   two\\nthree"
        editor.setSelectionRange(1, 1)
    `)
    const pos = () => driver.executeScript<number>('return document.getElementById("plain").selectionStart')
    await driver.actions().sendKeys("w").perform()
    expect(await pos()).toBe(6)
    await driver.actions().sendKeys("w").perform()
    expect(await pos()).toBe(10)
    await driver.actions().sendKeys("w").perform()
    expect(await pos()).toBe(15)
    await driver.actions().sendKeys("b").perform()
    expect(await pos()).toBe(10)
    await driver.actions().sendKeys("b").perform()
    expect(await pos()).toBe(6)
    await driver.actions().sendKeys("b").perform()
    expect(await pos()).toBe(0)
    expect(await driver.findElement(By.id("plain")).getAttribute("value")).toBe("one   two\nthree")
})

test("w and b recover from a caret a re-render re-anchored on the host", async () => {
    const driver = await getDriver()
    await openInput(driver)
    await driver.findElement(By.id("rich")).click()
    await driver.actions().sendKeys(Key.F8).perform()
    const html = await driver.executeScript<string>('return document.getElementById("rich").innerHTML')
    const pos = () => driver.executeScript<number>(`
        const editor = document.getElementById("rich")
        const selection = document.getSelection()
        const node = selection.anchorNode, offset = selection.anchorOffset
        selection.setBaseAndExtent(editor, 0, node, offset)
        const position = selection.toString().length
        selection.setBaseAndExtent(node, offset, node, offset)
        return position
    `)
    // What a rich editor leaves behind after rewriting the DOM around
    // the caret - Jira converting \`text\` into a code span does this:
    // the selection on an element above every block, between children.
    await driver.executeScript(`
        const editor = document.getElementById("rich")
        document.getSelection().setBaseAndExtent(editor, 1, editor, 1)
        return true
    `)
    await driver.actions().sendKeys("w").perform()
    expect(await pos()).toBe(7)
    await driver.actions().sendKeys("b").perform()
    expect(await pos()).toBe(4)
    await driver.actions().sendKeys("b").perform()
    expect(await pos()).toBe(0)
    // The same before the first block and past the last one.
    await driver.executeScript(`
        const editor = document.getElementById("rich")
        document.getSelection().setBaseAndExtent(editor, 0, editor, 0)
        return true
    `)
    await driver.actions().sendKeys("w").perform()
    expect(await pos()).toBe(4)
    await driver.executeScript(`
        const editor = document.getElementById("rich")
        document.getSelection().setBaseAndExtent(editor, 2, editor, 2)
        return true
    `)
    await driver.actions().sendKeys("b").perform()
    expect(await pos()).toBe(4)
    expect(await driver.executeScript<string>('return document.getElementById("rich").innerHTML')).toBe(html)
})

test("G, gg and half-page motions keep the caret in view", async () => {
    const driver = await getDriver()
    await openInput(driver)
    await driver.findElement(By.id("tall")).click()
    await driver.actions().sendKeys(Key.F8).perform()
    await driver.executeScript(`
        const first = document.getElementById("tall").firstChild.firstChild
        document.getSelection().setBaseAndExtent(first, 0, first, 0)
        return true
    `)
    const caretInView = () => driver.executeScript<boolean>(`
        const rect = document.getSelection().getRangeAt(0).getBoundingClientRect()
        return rect.top >= 0 && rect.bottom <= window.innerHeight
    `)
    const scrollY = () => driver.executeScript<number>("return window.scrollY")

    // The end of the document is far below the fold.
    await driver.actions().sendKeys("G").perform()
    expect(await caretInView()).toBe(true)
    expect(await scrollY()).toBeGreaterThan(0)

    // gg returns to the first row.
    await driver.actions().sendKeys("g").perform()
    await driver.actions().sendKeys("g").perform()
    expect(await caretInView()).toBe(true)
    // Back near the top, with the ten-line context margin above the caret.
    expect(await scrollY()).toBeLessThan(100)

    // Half-page moves scroll instead of leaving the caret off-screen.
    await driver.actions().keyDown(Key.CONTROL).sendKeys("d").keyUp(Key.CONTROL)
        .perform()
    expect(await caretInView()).toBe(true)
    expect(await scrollY()).toBeGreaterThan(0)
})
