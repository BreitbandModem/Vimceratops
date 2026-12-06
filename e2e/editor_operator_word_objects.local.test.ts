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
            await tri.config.set("inputmaps", "d", "vim.operator_start d")
            await tri.config.set("inputmaps", "c", "vim.operator_start c")
            await tri.config.set("inputmaps", "v", "mode editorvisual")
            await tri.config.set("inputmodeblockunmapped", "true")
        })()
    `)
    await driver.get(`http://127.0.0.1:${(server.address() as AddressInfo).port}/`)
    await driver.findElement(By.id(id)).click()
    await driver.actions().sendKeys(Key.F8).perform()
}
const object = (driver: Driver, op: string, scope: string) =>
    driver.actions().sendKeys(op).perform().then(() => driver.actions().sendKeys(scope, "w").perform())

test("diw removes only the word, while daw includes following whitespace", async () => {
    const driver = await getDriver()
    await openEditor(driver, "plain")
    const reset = () => driver.executeScript(`
        const editor = document.getElementById("plain")
        editor.value = "one two three"
        editor.setSelectionRange(5, 5)
    `)
    await reset()
    await object(driver, "d", "i")
    expect(await driver.findElement(By.id("plain")).getAttribute("value")).toBe("one  three")
    await reset()
    await object(driver, "d", "a")
    expect(await driver.findElement(By.id("plain")).getAttribute("value")).toBe("one three")
})

test("ciw and caw enter insert mode with distinct whitespace ranges", async () => {
    const driver = await getDriver()
    await openEditor(driver, "plain")
    const reset = () => driver.executeScript(`
        const editor = document.getElementById("plain")
        editor.value = "one two three"
        editor.setSelectionRange(5, 5)
    `)
    await reset()
    await object(driver, "c", "i")
    await driver.actions().sendKeys("NEW").perform()
    expect(await driver.findElement(By.id("plain")).getAttribute("value")).toBe("one NEW three")
    await driver.actions().sendKeys(Key.F8).perform()
    await reset()
    await object(driver, "c", "a")
    expect(await driver.findElement(By.id("plain")).getAttribute("value")).toBe("one three")
    await driver.actions().sendKeys("NEW ").perform()
    expect(await driver.findElement(By.id("plain")).getAttribute("value")).toBe("one NEW three")
})

test("aw uses preceding whitespace at the end of a line", async () => {
    const driver = await getDriver()
    await openEditor(driver, "plain")
    await driver.executeScript(`
        const editor = document.getElementById("plain")
        editor.value = "one two"
        editor.setSelectionRange(5, 5)
    `)
    await object(driver, "d", "a")
    expect(await driver.findElement(By.id("plain")).getAttribute("value")).toBe("one")
})

test("viw and vaw select word and around-word ranges", async () => {
    const driver = await getDriver()
    await openEditor(driver, "plain")
    await driver.executeScript(`
        const editor = document.getElementById("plain")
        editor.value = "foo.bar baz"
        editor.setSelectionRange(3, 3)
    `)
    const selected = () => driver.executeScript<string>(`
        const editor = document.getElementById("plain")
        return editor.value.slice(editor.selectionStart, editor.selectionEnd)
    `)
    await driver.actions().sendKeys("v").perform()
    await driver.actions().sendKeys("i", "w").perform()
    expect(await selected()).toBe(".")
    await driver.executeScript('document.getElementById("plain").setSelectionRange(5, 5)')
    await driver.actions().sendKeys("a", "w").perform()
    expect(await selected()).toBe("bar ")
})

test("diw and daw preserve rich-text formatting and Undo", async () => {
    const driver = await getDriver()
    await openEditor(driver, "rich")
    const html = await driver.executeScript<string>(`
        const editor = document.getElementById("rich")
        const text = editor.childNodes[1]
        document.getSelection().setBaseAndExtent(text, 2, text, 2)
        return editor.innerHTML
    `)
    await object(driver, "d", "i")
    expect(await driver.executeScript<string>(`
        return document.getElementById("rich").textContent.replaceAll("\\u00a0", " ")
    `)).toBe("bold  next italic")
    expect(await driver.executeScript<boolean>('return document.execCommand("undo")')).toBe(true)
    expect(await driver.executeScript<string>('return document.getElementById("rich").innerHTML')).toBe(html)
    await driver.executeScript(`
        const text = document.getElementById("rich").childNodes[1]
        document.getSelection().setBaseAndExtent(text, 2, text, 2)
    `)
    await object(driver, "d", "a")
    expect(await driver.executeScript<string>('return document.getElementById("rich").textContent')).toBe("bold next italic")
    expect(await driver.executeScript<string>('return document.querySelector("#rich strong").textContent')).toBe("bold ")
    expect(await driver.executeScript<string>('return document.querySelector("#rich em").textContent')).toBe(" italic")
})
