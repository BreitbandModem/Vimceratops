import { createServer } from "http"
import { AddressInfo } from "net"
import { By, Key } from "selenium-webdriver"
import { Driver } from "selenium-webdriver/firefox"
import { getDriver, quitDrivers } from "./utils"

jest.setTimeout(35000)

test("lowercase Vim word motions stop at punctuation runs", async () => {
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
                await tri.config.set("inputmaps", "w", "vim.forward_word")
                await tri.config.set("inputmaps", "b", "vim.backward_word")
            })()
        `)
        await driver.get(`http://127.0.0.1:${(server.address() as AddressInfo).port}/`)
        await driver.findElement(By.id("editor")).click()
        await driver.actions().sendKeys(Key.F8).perform()
        await driver.executeScript(`
            const editor = document.getElementById("editor")
            editor.value = "foo.bar baz"
            editor.setSelectionRange(1, 1)
        `)
        const pos = () => driver.executeScript<number>('return document.getElementById("editor").selectionStart')
        for (const expected of [3, 4, 8]) {
            await driver.actions().sendKeys("w").perform()
            expect(await pos()).toBe(expected)
        }
        for (const expected of [4, 3, 0]) {
            await driver.actions().sendKeys("b").perform()
            expect(await pos()).toBe(expected)
        }
        expect(await driver.findElement(By.id("editor")).getAttribute("value")).toBe("foo.bar baz")
    } finally {
        await quitDrivers()
        await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()))
    }
})
