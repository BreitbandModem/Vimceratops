import { createServer } from "http"
import { AddressInfo } from "net"
import { By, Key } from "selenium-webdriver"
import { Driver } from "selenium-webdriver/firefox"
import { getDriver, quitDrivers } from "./utils"

jest.setTimeout(35000)

const server = createServer((request, response) => {
    response.setHeader("Content-Type", "text/html")
    const markup = request.url === "/rich"
        ? '<div contenteditable="true" id="editor"><p>say <strong>"bold </strong><em>and italic"</em> done</p></div>'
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

test('i" selects through inline formatting without changing HTML', async () => {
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
    expect(await driver.executeScript<string>('return document.getSelection().toString()')).toBe("bold and italic")
    expect(await driver.executeScript<string>('return document.getElementById("editor").innerHTML')).toBe(html)
})

test('i" ignores escaped quotes and accepts a caret on either delimiter', async () => {
    const driver = await getDriver()
    await openEditor(driver, "plain")
    const value = 'say "one \\"two\\" three" now'
    const open = value.indexOf('"'), close = value.lastIndexOf('"')
    await driver.executeScript(`
        const editor = document.getElementById("editor")
        editor.value = ${JSON.stringify(value)}
        editor.setSelectionRange(${value.indexOf("three") + 2}, ${value.indexOf("three") + 2})
    `)
    const selected = () => driver.executeScript<[number, number, string]>(`
        const editor = document.getElementById("editor")
        return [editor.selectionStart, editor.selectionEnd, editor.value.slice(editor.selectionStart, editor.selectionEnd)]
    `)
    await driver.actions().sendKeys("v").perform()
    await insideQuotes(driver)
    expect(await selected()).toEqual([open + 1, close, value.slice(open + 1, close)])
    for (const pos of [open, close + 1]) {
        await driver.executeScript(`document.getElementById("editor").setSelectionRange(${pos}, ${pos})`)
        await insideQuotes(driver)
        expect(await selected()).toEqual([open + 1, close, value.slice(open + 1, close)])
    }
    expect(await driver.findElement(By.id("editor")).getAttribute("value")).toBe(value)
})

test('i" leaves an unmatched quote alone', async () => {
    const driver = await getDriver()
    await openEditor(driver, "plain")
    await driver.executeScript(`
        const editor = document.getElementById("editor")
        editor.value = 'unclosed "phrase'
        editor.setSelectionRange(12, 12)
    `)
    await driver.actions().sendKeys("v").perform()
    await insideQuotes(driver)
    expect(await driver.executeScript<[number, number, string]>(`
        const editor = document.getElementById("editor")
        return [editor.selectionStart, editor.selectionEnd, editor.value]
    `)).toEqual([12, 12, 'unclosed "phrase'])
})
