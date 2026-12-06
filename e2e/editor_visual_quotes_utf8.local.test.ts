import { createServer } from "http"
import { AddressInfo } from "net"
import { By, Key } from "selenium-webdriver"
import { Driver } from "selenium-webdriver/firefox"
import { getDriver, quitDrivers } from "./utils"

jest.setTimeout(35000)

test('i" selects curly quotes spanning rich-text paragraphs in UTF-8', async () => {
    const server = createServer((_request, response) => {
        response.setHeader("Content-Type", "text/html; charset=utf-8")
        response.end('<!doctype html><div contenteditable="true" id="editor"><p>say <strong>“bold</strong></p><p><em>and italic”</em> done</p></div>')
    })
    await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve))
    try {
        const driver: Driver = await getDriver()
        await driver.executeScript(`
            return (async () => {
                await tri.config.set("imaps", "<F8>", "mode input")
                await tri.config.set("inputmaps", "v", "mode editorvisual")
            })()
        `)
        await driver.get(`http://127.0.0.1:${(server.address() as AddressInfo).port}/`)
        await driver.findElement(By.id("editor")).click()
        await driver.actions().sendKeys(Key.F8).perform()
        const html = await driver.executeScript<string>(`
            const editor = document.getElementById("editor")
            const text = editor.querySelector("em").firstChild
            document.getSelection().setBaseAndExtent(text, 4, text, 4)
            return editor.innerHTML
        `)
        const selected = () => driver.executeScript<string>('return document.getSelection().toString()')
        await driver.actions().sendKeys("v").perform()
        await driver.actions().sendKeys("i", '"').perform()
        expect(await selected()).toContain("bold")
        expect(await selected()).toContain("and italic")
        expect(await selected()).toContain("\n")
        await driver.executeScript(`
            const text = document.querySelector("#editor p").firstChild
            document.getSelection().setBaseAndExtent(text, 1, text, 1)
        `)
        await driver.actions().sendKeys("i", '"').perform()
        expect(await selected()).toContain("and italic")
        expect(await driver.executeScript<string>('return document.getElementById("editor").innerHTML')).toBe(html)
    } finally {
        await quitDrivers()
        await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()))
    }
})
