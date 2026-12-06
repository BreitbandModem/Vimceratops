import { createServer } from "http"
import { AddressInfo } from "net"
import { By, Key } from "selenium-webdriver"
import { Driver } from "selenium-webdriver/firefox"
import { getDriver, quitDrivers } from "./utils"

jest.setTimeout(35000)

test("o swaps the active edge even with only one visual line selected", async () => {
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
                await tri.config.set("inputmaps", "V", "vim.visual_line_start")
            })()
        `)
        await driver.get(`http://127.0.0.1:${(server.address() as AddressInfo).port}/`)
        await driver.findElement(By.id("editor")).click()
        await driver.actions().sendKeys(Key.F8).perform()
        await driver.executeScript(`
            const editor = document.getElementById("editor")
            editor.value = "one\\ntwo"
            editor.setSelectionRange(5, 5)
        `)
        const selection = () => driver.executeScript<[number, number, string]>(`
            const editor = document.getElementById("editor")
            return [editor.selectionStart, editor.selectionEnd, editor.selectionDirection]
        `)
        await driver.actions().sendKeys("V").perform()
        expect(await selection()).toEqual([4, 7, "forward"])
        await driver.actions().sendKeys("o").perform()
        expect(await selection()).toEqual([4, 7, "backward"])
        await driver.actions().sendKeys("k").perform()
        expect(await selection()).toEqual([0, 7, "backward"])
    } finally {
        await quitDrivers()
        await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()))
    }
})
