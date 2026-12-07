import { createServer } from "http"
import { AddressInfo } from "net"
import { By, Key } from "selenium-webdriver"
import { Driver } from "selenium-webdriver/firefox"
import { getDriver, quitDrivers } from "./utils"

jest.setTimeout(35000)

const server = createServer((_request, response) => {
    response.setHeader("Content-Type", "text/html")
    response.end('<!doctype html><textarea id="source"></textarea><textarea id="dest"></textarea><div contenteditable="true" id="rich"><strong>bold</strong> word</div>')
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
            await tri.config.set("inputmaps", "p", "vim.put_after")
            await tri.config.set("inputmaps", "P", "vim.put_before")
            await tri.config.set("inputmodeblockunmapped", "true")
        })()
    `)
    await driver.get(`http://127.0.0.1:${(server.address() as AddressInfo).port}/`)
    await driver.findElement(By.id("source")).click()
    await driver.actions().sendKeys(Key.F8).perform()
}

async function yankWord(driver: Driver) {
    await driver.executeScript(`
        const editor = document.getElementById("source")
        editor.value = "X"
        editor.setSelectionRange(0, 0)
    `)
    await driver.actions().sendKeys("y").perform()
    await driver.actions().sendKeys("i", "w").perform()
}

test("characterwise p and P both insert at the caret", async () => {
    const driver = await getDriver()
    await openEditor(driver)
    await yankWord(driver)
    await driver.findElement(By.id("dest")).click()
    const reset = () => driver.executeScript(`
        const editor = document.getElementById("dest")
        editor.value = "abcd"
        editor.setSelectionRange(1, 1)
    `)
    await reset()
    await driver.actions().sendKeys("p").perform()
    expect(await driver.findElement(By.id("dest")).getAttribute("value")).toBe("aXbcd")
    await reset()
    await driver.actions().sendKeys("P").perform()
    expect(await driver.findElement(By.id("dest")).getAttribute("value")).toBe("aXbcd")
})

test("characterwise p preserves surrounding rich-text formatting and Undo", async () => {
    const driver = await getDriver()
    await openEditor(driver)
    await yankWord(driver)
    await driver.findElement(By.id("rich")).click()
    const before = await driver.executeScript<string>(`
        const editor = document.getElementById("rich")
        const text = editor.lastChild
        document.getSelection().setBaseAndExtent(text, 1, text, 1)
        return editor.innerHTML
    `)
    await driver.actions().sendKeys("p").perform()
    // Firefox serialises the leading space before the inserted text as
    // &nbsp; to keep it in the contenteditable.
    expect((await driver.executeScript<string>('return document.getElementById("rich").innerHTML'))
        .replace(/&nbsp;|\u00a0/g, " ")).toBe('<strong>bold</strong> Xword')
    expect(await driver.executeScript<boolean>('return document.execCommand("undo")')).toBe(true)
    expect(await driver.executeScript<string>('return document.getElementById("rich").innerHTML')).toBe(before)
})

test("linewise p/P place a yanked line below or above a textarea line", async () => {
    const driver = await getDriver()
    await openEditor(driver)
    await driver.executeScript(`
        const editor = document.getElementById("source")
        editor.value = "two"
        editor.setSelectionRange(1, 1)
    `)
    await driver.actions().sendKeys("y").perform()
    await driver.actions().sendKeys("y").perform()
    await driver.findElement(By.id("dest")).click()
    const reset = () => driver.executeScript(`
        const editor = document.getElementById("dest")
        editor.value = "one\\nthree"
        editor.setSelectionRange(1, 1)
    `)
    await reset()
    await driver.actions().sendKeys("p").perform()
    expect(await driver.findElement(By.id("dest")).getAttribute("value")).toBe("one\ntwo\nthree")
    await reset()
    await driver.actions().sendKeys("P").perform()
    expect(await driver.findElement(By.id("dest")).getAttribute("value")).toBe("two\none\nthree")
    await reset()
    await driver.executeScript('document.getElementById("dest").setSelectionRange(6, 6)')
    await driver.actions().sendKeys("p").perform()
    expect(await driver.findElement(By.id("dest")).getAttribute("value")).toBe("one\nthree\ntwo")
})

test("linewise paste into rich text declines rather than flattening blocks", async () => {
    const driver = await getDriver()
    await openEditor(driver)
    await driver.executeScript(`
        const editor = document.getElementById("source")
        editor.value = "two"
        editor.setSelectionRange(1, 1)
    `)
    await driver.actions().sendKeys("y").perform()
    await driver.actions().sendKeys("y").perform()
    await driver.findElement(By.id("rich")).click()
    const before = await driver.executeScript<string>('return document.getElementById("rich").innerHTML')
    await driver.actions().sendKeys("p").perform()
    expect(await driver.executeScript<string>('return document.getElementById("rich").innerHTML')).toBe(before)
})
