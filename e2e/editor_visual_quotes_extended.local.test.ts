import { createServer } from "http"
import { AddressInfo } from "net"
import { By, Key } from "selenium-webdriver"
import { Driver } from "selenium-webdriver/firefox"
import { getDriver, quitDrivers } from "./utils"

jest.setTimeout(35000)

const server = createServer((request, response) => {
    response.setHeader("Content-Type", "text/html; charset=utf-8")
    const markup = request.url === "/rich"
        ? '<div contenteditable="true" id="editor"><p>say <strong>“bold</strong></p><p><em>and italic”</em> done</p></div>'
        : '<textarea id="editor"></textarea>'
    response.end(`<!doctype html>${markup}`)
})
beforeAll(async () => {
    await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve))
})
afterAll(async () => {
    await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()))
})
afterEach(quitDrivers)

async function openEditor(driver: Driver, path: string) {
    await driver.executeScript(`
        return (async () => {
            await tri.config.set("imaps", "<F8>", "mode input")
            await tri.config.set("inputmaps", "v", "mode editorvisual")
        })()
    `)
    await driver.get(`http://127.0.0.1:${(server.address() as AddressInfo).port}/${path}`)
    await driver.findElement(By.id("editor")).click()
    await driver.actions().sendKeys(Key.F8).perform()
}
const insideQuotes = (driver: Driver) => driver.actions().sendKeys("i", '"').perform()

test('i" selects inside Jira-style curly quotes', async () => {
    const driver = await getDriver()
    await openEditor(driver, "plain")
    const value = 'say “quoted text” now'
    await driver.executeScript(`
        const editor = document.getElementById("editor")
        editor.value = ${JSON.stringify(value)}
        editor.setSelectionRange(${value.indexOf("text") + 1}, ${value.indexOf("text") + 1})
    `)
    await driver.actions().sendKeys("v").perform()
    await insideQuotes(driver)
    expect(await driver.executeScript<string>(`
        const editor = document.getElementById("editor")
        return editor.value.slice(editor.selectionStart, editor.selectionEnd)
    `)).toBe("quoted text")
    expect(await driver.findElement(By.id("editor")).getAttribute("value")).toBe(value)
})

test('i" looks forward for the next pair opening on the current line', async () => {
    const driver = await getDriver()
    await openEditor(driver, "plain")
    const value = 'left "first" gap “second” tail'
    const caret = value.indexOf("gap") + 2
    await driver.executeScript(`
        const editor = document.getElementById("editor")
        editor.value = ${JSON.stringify(value)}
        editor.setSelectionRange(${caret}, ${caret})
    `)
    const selected = () => driver.executeScript<string>(`
        const editor = document.getElementById("editor")
        return editor.value.slice(editor.selectionStart, editor.selectionEnd)
    `)
    await driver.actions().sendKeys("v").perform()
    await insideQuotes(driver)
    expect(await selected()).toBe("second")
    await driver.executeScript('document.getElementById("editor").setSelectionRange(0, 0)')
    await insideQuotes(driver)
    expect(await selected()).toBe("first")
    await driver.executeScript(`
        const editor = document.getElementById("editor")
        editor.value = 'before\\nnext "target"'
        editor.setSelectionRange(0, 0)
    `)
    await insideQuotes(driver)
    expect(await selected()).toBe("")
})

test('i" selects a pair spanning textarea lines, including its newline', async () => {
    const driver = await getDriver()
    await openEditor(driver, "plain")
    const value = 'start “first\nsecond” end'
    const caret = value.indexOf("second") + 2
    await driver.executeScript(`
        const editor = document.getElementById("editor")
        editor.value = ${JSON.stringify(value)}
        editor.setSelectionRange(${caret}, ${caret})
    `)
    await driver.actions().sendKeys("v").perform()
    await insideQuotes(driver)
    expect(await driver.executeScript<string>(`
        const editor = document.getElementById("editor")
        return editor.value.slice(editor.selectionStart, editor.selectionEnd)
    `)).toBe("first\nsecond")
})

test('i" selects across rich-text paragraphs without changing markup', async () => {
    const driver = await getDriver()
    await openEditor(driver, "rich")
    const html = await driver.executeScript<string>(`
        const editor = document.getElementById("editor")
        const text = editor.querySelector("em").firstChild
        document.getSelection().setBaseAndExtent(text, 4, text, 4)
        return editor.innerHTML
    `)
    await driver.actions().sendKeys("v").perform()
    await insideQuotes(driver)
    const selected = await driver.executeScript<string>('return document.getSelection().toString()')
    expect(selected).toContain("bold")
    expect(selected).toContain("and italic")
    expect(selected).toContain("\n")
    expect(await driver.executeScript<string>('return document.getElementById("editor").innerHTML')).toBe(html)
})
