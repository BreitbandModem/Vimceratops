import { createServer } from "http"
import { AddressInfo } from "net"
import { By, Key } from "selenium-webdriver"
import { Driver } from "selenium-webdriver/firefox"
import { getDriver, quitDrivers } from "./utils"

jest.setTimeout(35000)

const server = createServer((_request, response) => {
    response.setHeader("Content-Type", "text/html")
    response.end('<!doctype html><textarea id="source"></textarea><div contenteditable="true" id="rich"><h2>Title</h2><p><strong>alpha</strong></p><p><em>omega</em></p></div>')
})
beforeAll(async () => {
    await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve))
})
afterAll(async () => {
    await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()))
})
afterEach(quitDrivers)

async function openEditor(driver: Driver) {
    await driver.executeScript(`
        return (async () => {
            await tri.config.set("imaps", "<F8>", "mode input")
            await tri.config.set("inputmaps", "y", "vim.operator_start y")
            await tri.config.set("inputmaps", "V", "vim.visual_line_start")
            await tri.config.set("inputmaps", "p", "vim.put_after")
            await tri.config.set("inputmaps", "P", "vim.put_before")
            await tri.config.set("inputmodeblockunmapped", "true")
        })()
    `)
    await driver.get(`http://127.0.0.1:${(server.address() as AddressInfo).port}/`)
    await driver.findElement(By.id("source")).click()
    await driver.actions().sendKeys(Key.F8).perform()
    await driver.executeScript(`
        const editor = document.getElementById("source")
        editor.value = "NEW"
        editor.setSelectionRange(1, 1)
    `)
    await driver.actions().sendKeys("y").perform()
    await driver.actions().sendKeys("y").perform()
    await driver.findElement(By.id("rich")).click()
    await driver.executeScript(`
        const text = document.querySelector("#rich strong").firstChild
        document.getSelection().setBaseAndExtent(text, 2, text, 2)
    `)
}

test("linewise p inserts a new rich-text paragraph below the current one", async () => {
    const driver = await getDriver()
    await openEditor(driver)
    await driver.actions().sendKeys("p").perform()
    expect(await driver.executeScript<string>('return document.getElementById("rich").innerHTML'))
        .toBe('<h2>Title</h2><p><strong>alpha</strong></p><p>NEW</p><p><em>omega</em></p>')
})

test("linewise P inserts a new rich-text paragraph above the current one", async () => {
    const driver = await getDriver()
    await openEditor(driver)
    await driver.actions().sendKeys("P").perform()
    expect(await driver.executeScript<string>('return document.getElementById("rich").innerHTML'))
        .toBe('<h2>Title</h2><p>NEW</p><p><strong>alpha</strong></p><p><em>omega</em></p>')
})

test("multiline linewise paste creates a rich-text paragraph per line", async () => {
    const driver = await getDriver()
    await openEditor(driver)
    await driver.findElement(By.id("source")).click()
    await driver.executeScript(`
        const editor = document.getElementById("source")
        editor.value = "A\\nB"
        editor.setSelectionRange(0, 0)
    `)
    await driver.actions().sendKeys("V").perform()
    await driver.actions().sendKeys("j").perform()
    await driver.actions().sendKeys("y").perform()
    await driver.findElement(By.id("rich")).click()
    await driver.executeScript(`
        const editor = document.getElementById("rich")
        const text = editor.querySelector("strong").firstChild
        document.getSelection().setBaseAndExtent(text, 2, text, 2)
    `)
    await driver.actions().sendKeys("p").perform()
    expect(await driver.executeScript<string>('return document.getElementById("rich").innerHTML'))
        .toBe('<h2>Title</h2><p><strong>alpha</strong></p><p>A</p><p>B</p><p><em>omega</em></p>')
})
