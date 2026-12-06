import { createServer } from "http"
import { AddressInfo } from "net"
import { By, Key } from "selenium-webdriver"
import { Driver } from "selenium-webdriver/firefox"
import { getDriver, quitDrivers } from "./utils"

jest.setTimeout(35000)

const server = createServer((_request, response) => {
    response.setHeader("Content-Type", "text/html")
    response.end('<!doctype html><div contenteditable="true" id="rich"><strong>bold</strong> <em>italic</em></div><textarea id="plain"></textarea>')
})
beforeAll(async () => {
    await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve))
})
afterAll(async () => {
    await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()))
})
afterEach(quitDrivers)

async function openEditor(driver: Driver, id: string): Promise<string> {
    const extensionUrl = await driver.getCurrentUrl()
    await driver.executeScript(`
        return (async () => {
            await tri.excmds.yank("baseline")
            await tri.config.set("imaps", "<F8>", "mode input")
            await tri.config.set("inputmaps", "v", "mode editorvisual")
            await tri.config.set("inputmodeblockunmapped", "true")
        })()
    `)
    await driver.get(`http://127.0.0.1:${(server.address() as AddressInfo).port}/`)
    await driver.findElement(By.id(id)).click()
    await driver.actions().sendKeys(Key.F8).perform()
    return extensionUrl
}

test("visual y copies multiline textarea text and collapses to the yank start", async () => {
    const driver = await getDriver()
    const extensionUrl = await openEditor(driver, "plain")
    await driver.executeScript(`
        const editor = document.getElementById("plain")
        editor.value = "one\\ntwo"
        editor.setSelectionRange(0, 0)
    `)
    await driver.actions().sendKeys("v").perform()
    await driver.executeScript('document.getElementById("plain").setSelectionRange(0, 7)')
    await driver.actions().sendKeys("y").perform()
    expect(await driver.executeScript<[number, number, string, boolean]>(`
        const editor = document.getElementById("plain")
        return [editor.selectionStart, editor.selectionEnd, editor.value, document.activeElement === editor]
    `)).toEqual([0, 0, "one\ntwo", true])
    await driver.get(extensionUrl)
    await driver.wait(() => driver.executeScript<boolean>("return Boolean(window.tri)"), 10000)
    expect(await driver.executeScript<string>('return tri.excmds.getclip()')).toBe("one\ntwo")
})

test("visual y copies selected rich text without flattening markup", async () => {
    const driver = await getDriver()
    const extensionUrl = await openEditor(driver, "rich")
    const html = await driver.executeScript<string>(`
        const editor = document.getElementById("rich")
        const text = editor.querySelector("strong").firstChild
        document.getSelection().setBaseAndExtent(text, 0, text, 4)
        return editor.innerHTML
    `)
    await driver.actions().sendKeys("v").perform()
    await driver.actions().sendKeys("y").perform()
    expect(await driver.executeScript<string>('return document.getSelection().toString()')).toBe("")
    expect(await driver.executeScript<string>('return document.getElementById("rich").innerHTML')).toBe(html)
    await driver.get(extensionUrl)
    await driver.wait(() => driver.executeScript<boolean>("return Boolean(window.tri)"), 10000)
    expect(await driver.executeScript<string>('return tri.excmds.getclip()')).toBe("bold")
})
