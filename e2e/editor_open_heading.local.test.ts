import { createServer } from "http"
import { AddressInfo } from "net"
import { By, Key } from "selenium-webdriver"
import { Driver } from "selenium-webdriver/firefox"
import { getDriver, quitDrivers } from "./utils"

jest.setTimeout(35000)

test("o after a heading creates a separate editable block without changing the heading", async () => {
    const server = createServer((_request, response) => {
        response.setHeader("Content-Type", "text/html")
        response.end('<!doctype html><div contenteditable="true" id="editor"><h2>Title</h2><p><strong>alpha</strong></p><p><em>omega</em></p></div>')
    })
    await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve))
    try {
        const driver: Driver = await getDriver()
        await driver.executeScript(`
            return (async () => {
                await tri.config.set("imaps", "<F8>", "mode input")
                await tri.config.set("inputmaps", "o", "vim.open_below")
                await tri.config.set("inputmodeblockunmapped", "true")
            })()
        `)
        await driver.get(`http://127.0.0.1:${(server.address() as AddressInfo).port}/`)
        await driver.findElement(By.id("editor")).click()
        await driver.actions().sendKeys(Key.F8).perform()
        await driver.executeScript(`
            const heading = document.querySelector("#editor h2").firstChild
            document.getSelection().setBaseAndExtent(heading, 2, heading, 2)
        `)
        await driver.actions().sendKeys("o").perform()
        await driver.actions().sendKeys("NEW").perform()
        expect(await driver.executeScript<string[]>(`
            const editor = document.getElementById("editor")
            return [...editor.children].map(element => element.textContent)
        `)).toEqual(["Title", "NEW", "alpha", "omega"])
    } finally {
        await quitDrivers()
        await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()))
    }
})
