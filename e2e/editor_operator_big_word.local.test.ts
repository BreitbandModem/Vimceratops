import { createServer } from "http"
import { AddressInfo } from "net"
import { By, Key } from "selenium-webdriver"
import { Driver } from "selenium-webdriver/firefox"
import { getDriver, quitDrivers } from "./utils"

jest.setTimeout(35000)

const server = createServer((_request, response) => {
    response.setHeader("Content-Type", "text/html")
    response.end('<!doctype html><div contenteditable="true" id="rich"><strong>bold </strong>foo.bar next<em> italic</em></div><textarea id="plain"></textarea>')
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
const object = (driver: Driver, operator: string, scope: string) =>
    driver.actions().sendKeys(operator).perform()
        .then(() => driver.actions().sendKeys(scope, "W").perform())

test("diW and daW treat punctuation as part of a WORD", async () => {
    const driver = await getDriver()
    await openEditor(driver, "plain")
    const reset = () => driver.executeScript(`
        const editor = document.getElementById("plain")
        editor.value = "pre foo.bar baz"
        editor.setSelectionRange(8, 8)
    `)
    await reset()
    await object(driver, "d", "i")
    expect(await driver.findElement(By.id("plain")).getAttribute("value")).toBe("pre  baz")
    await reset()
    await object(driver, "d", "a")
    expect(await driver.findElement(By.id("plain")).getAttribute("value")).toBe("pre baz")
})

test("ciW and caW enter insert mode with distinct whitespace ranges", async () => {
    const driver = await getDriver()
    await openEditor(driver, "plain")
    const reset = () => driver.executeScript(`
        const editor = document.getElementById("plain")
        editor.value = "pre foo.bar baz"
        editor.setSelectionRange(8, 8)
    `)
    await reset()
    await object(driver, "c", "i")
    await driver.actions().sendKeys("NEW").perform()
    expect(await driver.findElement(By.id("plain")).getAttribute("value")).toBe("pre NEW baz")
    await driver.actions().sendKeys(Key.F8).perform()
    await reset()
    await object(driver, "c", "a")
    expect(await driver.findElement(By.id("plain")).getAttribute("value")).toBe("pre baz")
    await driver.actions().sendKeys("NEW ").perform()
    expect(await driver.findElement(By.id("plain")).getAttribute("value")).toBe("pre NEW baz")
})

test("viW and vaW select the non-whitespace WORD and its adjacent space", async () => {
    const driver = await getDriver()
    await openEditor(driver, "plain")
    await driver.executeScript(`
        const editor = document.getElementById("plain")
        editor.value = "pre foo.bar baz"
        editor.setSelectionRange(8, 8)
    `)
    const selected = () => driver.executeScript<string>(`
        const editor = document.getElementById("plain")
        return editor.value.slice(editor.selectionStart, editor.selectionEnd)
    `)
    await driver.actions().sendKeys("v").perform()
    await driver.actions().sendKeys("i", "W").perform()
    expect(await selected()).toBe("foo.bar")
    await driver.actions().sendKeys("a", "W").perform()
    expect(await selected()).toBe("foo.bar ")
})

test("diW preserves rich-text neighbors and participates in Undo", async () => {
    const driver = await getDriver()
    await openEditor(driver, "rich")
    const before = await driver.executeScript<string>(`
        const editor = document.getElementById("rich")
        const text = editor.childNodes[1]
        document.getSelection().setBaseAndExtent(text, 5, text, 5)
        return editor.innerHTML
    `)
    await object(driver, "d", "i")
    expect(await driver.executeScript<string>(`
        return document.getElementById("rich").textContent.replaceAll("\\u00a0", " ")
    `)).toBe("bold  next italic")
    expect(await driver.executeScript<string>('return document.querySelector("#rich strong").textContent')).toBe("bold ")
    expect(await driver.executeScript<string>('return document.querySelector("#rich em").textContent')).toBe(" italic")
    expect(await driver.executeScript<boolean>('return document.execCommand("undo")')).toBe(true)
    expect(await driver.executeScript<string>('return document.getElementById("rich").innerHTML')).toBe(before)
})
