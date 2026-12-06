import { createServer } from "http"
import { AddressInfo } from "net"
import { By, Key } from "selenium-webdriver"
import { Driver } from "selenium-webdriver/firefox"
import { getDriver, quitDrivers } from "./utils"

jest.setTimeout(35000)

test("j and k stay at the same column at the outer line boundaries", async () => {
    const server = createServer((_request, response) => {
        response.setHeader("Content-Type", "text/html")
        response.end('<!doctype html><textarea id="editor"></textarea>')
    })
    await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve))
    try {
        const driver: Driver = await getDriver()
        await driver.executeScript(`
            return (async () => {
                await tri.config.set("imaps", "<F8>", "mode input")
                await tri.config.set("inputmaps", "j", "vim.next_line")
                await tri.config.set("inputmaps", "k", "vim.previous_line")
            })()
        `)
        await driver.get(`http://127.0.0.1:${(server.address() as AddressInfo).port}/`)
        await driver.findElement(By.id("editor")).click()
        await driver.actions().sendKeys(Key.F8).perform()
        await driver.executeScript(`
            const editor = document.getElementById("editor")
            editor.value = "abc\\ndef"
            editor.setSelectionRange(1, 1)
        `)
        const pos = () => driver.executeScript<number>('return document.getElementById("editor").selectionStart')
        await driver.actions().sendKeys("k").perform()
        expect(await pos()).toBe(1)
        await driver.executeScript('document.getElementById("editor").setSelectionRange(5, 5)')
        await driver.actions().sendKeys("j").perform()
        expect(await pos()).toBe(5)
        expect(await driver.findElement(By.id("editor")).getAttribute("value")).toBe("abc\ndef")
    } finally {
        await quitDrivers()
        await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()))
    }
})
