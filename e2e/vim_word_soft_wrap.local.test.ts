import { createServer } from "http"
import { AddressInfo } from "net"
import { By, Key } from "selenium-webdriver"
import { Driver } from "selenium-webdriver/firefox"
import { getDriver, quitDrivers } from "./utils"

jest.setTimeout(35000)

test("b crosses a soft-wrapped line boundary, even after h", async () => {
    const server = createServer((_request, response) => {
        response.setHeader("Content-Type", "text/html")
        response.end('<!doctype html><div contenteditable="true" id="editor" style="font:20px/1.5 monospace;width:6ch;white-space:pre-wrap;overflow-wrap:normal">alpha beta gamma</div>')
    })
    await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve))
    try {
        const driver: Driver = await getDriver()
        await driver.executeScript(`
            return (async () => {
                await tri.config.set("imaps", "<F8>", "mode input")
                await tri.config.set("inputmaps", "h", "vim.backward_char")
                await tri.config.set("inputmaps", "b", "vim.backward_word")
            })()
        `)
        await driver.get(`http://127.0.0.1:${(server.address() as AddressInfo).port}/`)
        await driver.findElement(By.id("editor")).click()
        await driver.actions().sendKeys(Key.F8).perform()
        const wraps = await driver.executeScript<boolean>(`
            const text = document.getElementById("editor").firstChild
            const range = document.createRange()
            range.setStart(text, 0); range.setEnd(text, 1)
            const firstLine = range.getBoundingClientRect().top
            range.setStart(text, 6); range.setEnd(text, 7)
            return range.getBoundingClientRect().top > firstLine
        `)
        expect(wraps).toBe(true)
        const reset = () => driver.executeScript(`
            const text = document.getElementById("editor").firstChild
            document.getSelection().setBaseAndExtent(text, 6, text, 6)
        `)
        const pos = () => driver.executeScript<number>('return document.getSelection().anchorOffset')
        await reset()
        await driver.actions().sendKeys("b").perform()
        expect(await pos()).toBe(0)
        await reset()
        await driver.actions().sendKeys("h", "b").perform()
        expect(await pos()).toBe(0)
        expect(await driver.executeScript<string>(
            'return document.getElementById("editor").textContent',
        )).toBe("alpha beta gamma")
    } finally {
        await quitDrivers()
        await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()))
    }
})
