import { createServer } from "http"
import { AddressInfo } from "net"
import { By, Key } from "selenium-webdriver"
import { Driver } from "selenium-webdriver/firefox"
import { getDriver, quitDrivers } from "./utils"

jest.setTimeout(35000)

test("b leaves the caret alone when no preceding word exists", async () => {
    const server = createServer((_request, response) => {
        response.setHeader("Content-Type", "text/html")
        response.end('<!doctype html><div contenteditable="true" id="editor">  foo</div>')
    })
    await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve))
    try {
        const driver: Driver = await getDriver()
        await driver.executeScript(`
            return (async () => {
                await tri.config.set("imaps", "<F8>", "mode input")
                await tri.config.set("inputmaps", "b", "vim.backward_word")
            })()
        `)
        await driver.get(`http://127.0.0.1:${(server.address() as AddressInfo).port}/`)
        await driver.findElement(By.id("editor")).click()
        await driver.actions().sendKeys(Key.F8).perform()
        await driver.executeScript(`
            const text = document.getElementById("editor").firstChild
            document.getSelection().setBaseAndExtent(text, 1, text, 1)
        `)
        await driver.actions().sendKeys("b").perform()
        expect(await driver.executeScript<number>(
            'return document.getSelection().anchorOffset',
        )).toBe(1)
        expect(await driver.executeScript<string>(
            'return document.getElementById("editor").textContent',
        )).toBe("  foo")
    } finally {
        await quitDrivers()
        await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()))
    }
})
