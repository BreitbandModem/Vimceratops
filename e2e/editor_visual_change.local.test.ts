import { createServer } from "http"
import { AddressInfo } from "net"
import { By, Key } from "selenium-webdriver"
import { Driver } from "selenium-webdriver/firefox"
import { getDriver, quitDrivers } from "./utils"

jest.setTimeout(35000)

const server = createServer((_request, response) => {
    response.setHeader("Content-Type", "text/html")
    response.end('<!doctype html><div contenteditable="true" id="rich"><h2>Title</h2><p><strong>alpha</strong></p><p><em>omega</em></p></div><div contenteditable="true" id="chars"><strong>bold </strong>word<em> italic</em></div><textarea id="plain"></textarea>')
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
            await tri.config.set("inputmaps", "v", "mode editorvisual")
            await tri.config.set("inputmaps", "V", "vim.visual_line_start")
            await tri.config.set("inputmodeblockunmapped", "true")
        })()
    `)
    await driver.get(`http://127.0.0.1:${(server.address() as AddressInfo).port}/`)
    await driver.findElement(By.id(id)).click()
    await driver.actions().sendKeys(Key.F8).perform()
}

test("characterwise c replaces a rich-text selection and enters insert mode", async () => {
    const driver = await getDriver()
    await openEditor(driver, "chars")
    await driver.executeScript(`
        const editor = document.getElementById("chars")
        const word = editor.childNodes[1]
        document.getSelection().setBaseAndExtent(word, 0, word, 0)
    `)
    await driver.actions().sendKeys("v").perform()
    await driver.actions().sendKeys("l", "l", "l", "l", "c").perform()
    await driver.actions().sendKeys("new").perform()
    expect(await driver.executeScript<string>('return document.getElementById("chars").innerHTML'))
        .toBe('<strong>bold </strong>new<em> italic</em>')
})

test("characterwise c replaces textarea text and permits typing", async () => {
    const driver = await getDriver()
    await openEditor(driver, "plain")
    await driver.executeScript(`
        const editor = document.getElementById("plain")
        editor.value = "hello world"
        editor.setSelectionRange(6, 6)
    `)
    await driver.actions().sendKeys("v").perform()
    await driver.actions().sendKeys("l", "l", "l", "l", "l", "c").perform()
    await driver.actions().sendKeys("there").perform()
    expect(await driver.findElement(By.id("plain")).getAttribute("value")).toBe("hello there")
})

test("linewise c keeps a rich-text paragraph and inserts into it", async () => {
    const driver = await getDriver()
    await openEditor(driver, "rich")
    await driver.executeScript(`
        const text = document.querySelector("#rich strong").firstChild
        document.getSelection().setBaseAndExtent(text, 2, text, 2)
    `)
    await driver.actions().sendKeys("V").perform()
    await driver.actions().sendKeys("c").perform()
    await driver.actions().sendKeys("NEW").perform()
    expect(await driver.executeScript<string>('return document.getElementById("rich").innerHTML'))
        .toBe('<h2>Title</h2><p>NEW</p><p><em>omega</em></p>')
})

test("linewise c replaces a textarea line including its newline", async () => {
    const driver = await getDriver()
    await openEditor(driver, "plain")
    await driver.executeScript(`
        const editor = document.getElementById("plain")
        editor.value = "one\\ntwo\\nthree"
        editor.setSelectionRange(5, 5)
    `)
    await driver.actions().sendKeys("V").perform()
    await driver.actions().sendKeys("c").perform()
    await driver.actions().sendKeys("TWO", Key.ENTER).perform()
    expect(await driver.findElement(By.id("plain")).getAttribute("value")).toBe("one\nTWO\nthree")
})

test("linewise c declines multiple rich-text blocks instead of merging them", async () => {
    const driver = await getDriver()
    await openEditor(driver, "rich")
    const html = await driver.executeScript<string>(`
        const editor = document.getElementById("rich")
        const text = editor.querySelector("strong").firstChild
        document.getSelection().setBaseAndExtent(text, 2, text, 2)
        return editor.innerHTML
    `)
    await driver.actions().sendKeys("V").perform()
    await driver.actions().sendKeys("j").perform()
    await driver.actions().sendKeys("c").perform()
    expect(await driver.executeScript<string>('return document.getElementById("rich").innerHTML')).toBe(html)
    expect(await driver.executeScript<boolean>('return document.getSelection().isCollapsed')).toBe(false)
})
