import { createServer } from "http"
import { AddressInfo } from "net"
import { By, Key } from "selenium-webdriver"
import { Driver } from "selenium-webdriver/firefox"
import { getDriver, quitDrivers } from "./utils"

jest.setTimeout(35000)

const server = createServer((_request, response) => {
    response.setHeader("Content-Type", "text/html")
    response.end('<!doctype html><div contenteditable="true" id="rich"><strong>bold </strong>word next<em> italic</em></div><textarea id="plain"></textarea>')
})
beforeAll(async () => {
    await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve))
})
afterAll(async () => {
    await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()))
})
afterEach(quitDrivers)

async function openEditor(driver: Driver, id: string) {
    await driver.executeScript(`
        return (async () => {
            await tri.config.set("imaps", "<F8>", "mode input")
            await tri.config.set("inputmaps", "c", "vim.operator_start c")
            await tri.config.set("inputmodeblockunmapped", "true")
        })()
    `)
    await driver.get(`http://127.0.0.1:${(server.address() as AddressInfo).port}/`)
    await driver.findElement(By.id(id)).click()
    await driver.actions().sendKeys(Key.F8).perform()
}

test("cw keeps following whitespace before typing replacement text", async () => {
    const driver = await getDriver()
    await openEditor(driver, "plain")
    await driver.executeScript(`
        const editor = document.getElementById("plain")
        editor.value = "alpha beta"
        editor.setSelectionRange(0, 0)
    `)
    await driver.actions().sendKeys("c").perform()
    await driver.actions().sendKeys("w").perform()
    await driver.actions().sendKeys("NEW").perform()
    expect(await driver.findElement(By.id("plain")).getAttribute("value")).toBe("NEW beta")
})

test("cw in rich text preserves formatting and the space before the next word", async () => {
    const driver = await getDriver()
    await openEditor(driver, "rich")
    await driver.executeScript(`
        const editor = document.getElementById("rich")
        const text = editor.childNodes[1]
        document.getSelection().setBaseAndExtent(text, 0, text, 0)
    `)
    await driver.actions().sendKeys("c").perform()
    await driver.actions().sendKeys("w").perform()
    await driver.actions().sendKeys("NEW").perform()
    expect(await driver.executeScript<string>('return document.getElementById("rich").innerHTML'))
        .toBe('<strong>bold </strong>NEW next<em> italic</em>')
})
