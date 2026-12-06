import { createServer } from "http"
import { AddressInfo } from "net"
import { By, Key } from "selenium-webdriver"
import { Driver } from "selenium-webdriver/firefox"
import { getDriver, quitDrivers } from "./utils"

jest.setTimeout(35000)

const server = createServer((_request, response) => {
    response.setHeader("Content-Type", "text/html")
    response.end('<!doctype html><div contenteditable="true" id="rich"><h2>Title</h2><p><strong>alpha</strong></p><p><em>omega</em></p></div><textarea id="plain"></textarea>')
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
            await tri.config.set("inputmaps", "<Escape>", "composite unfocus | mode normal")
        })()
    `)
    await driver.get(`http://127.0.0.1:${(server.address() as AddressInfo).port}/`)
    await driver.findElement(By.id(id)).click()
    await driver.actions().sendKeys(Key.F8).perform()
}

test("visual d removes a backward selection without flattening rich formatting; Undo restores it", async () => {
    const driver = await getDriver()
    await openEditor(driver, "rich")
    const before = await driver.executeScript<string>(`
        const editor = document.getElementById("rich")
        const text = editor.querySelector("strong").firstChild
        document.getSelection().setBaseAndExtent(text, 5, text, 5)
        return editor.innerHTML
    `)
    await driver.actions().sendKeys("v").perform()
    await driver.actions().sendKeys("h", "h", "h", "h", "h").perform()
    expect(await driver.executeScript<string>('return document.getSelection().toString()')).toBe("alpha")
    await driver.actions().sendKeys("d").perform()
    expect(await driver.executeScript<string>('return document.getElementById("rich").innerHTML'))
        .toBe('<h2>Title</h2><p><strong><br></strong></p><p><em>omega</em></p>')
    expect(await driver.executeScript<boolean>('return document.execCommand("undo")')).toBe(true)
    expect(await driver.executeScript<string>('return document.getElementById("rich").innerHTML')).toBe(before)
    await driver.actions().sendKeys(Key.ESCAPE).perform()
    expect(await driver.executeScript<boolean>('return document.activeElement?.id === "rich"')).toBe(false)
})

test("visual d deletes a textarea selection and participates in Undo", async () => {
    const driver = await getDriver()
    await openEditor(driver, "plain")
    await driver.executeScript(`
        const editor = document.getElementById("plain")
        editor.value = "hello world"
        editor.setSelectionRange(6, 6)
    `)
    await driver.actions().sendKeys("v").perform()
    await driver.actions().sendKeys("l", "l", "l", "l", "l", "d").perform()
    expect(await driver.findElement(By.id("plain")).getAttribute("value")).toBe("hello ")
    expect(await driver.executeScript<boolean>('return document.execCommand("undo")')).toBe(true)
    expect(await driver.findElement(By.id("plain")).getAttribute("value")).toBe("hello world")
})

test("linewise d removes one rich-text block and Undo restores its markup", async () => {
    const driver = await getDriver()
    await openEditor(driver, "rich")
    const before = await driver.executeScript<string>(`
        const editor = document.getElementById("rich")
        const text = editor.querySelector("strong").firstChild
        document.getSelection().setBaseAndExtent(text, 2, text, 2)
        return editor.innerHTML
    `)
    await driver.actions().sendKeys("V").perform()
    await driver.actions().sendKeys("d").perform()
    expect(await driver.executeScript<string>('return document.getElementById("rich").innerHTML'))
        .toBe('<h2>Title</h2><p><em>omega</em></p>')
    expect(await driver.executeScript<boolean>('return document.execCommand("undo")')).toBe(true)
    expect(await driver.executeScript<string>('return document.getElementById("rich").innerHTML')).toBe(before)
})

test("linewise d removes a complete textarea line, including its newline", async () => {
    const driver = await getDriver()
    await openEditor(driver, "plain")
    await driver.executeScript(`
        const editor = document.getElementById("plain")
        editor.value = "one\\ntwo\\nthree"
        editor.setSelectionRange(5, 5)
    `)
    await driver.actions().sendKeys("V").perform()
    await driver.actions().sendKeys("d").perform()
    expect(await driver.findElement(By.id("plain")).getAttribute("value")).toBe("one\nthree")
    expect(await driver.executeScript<boolean>('return document.execCommand("undo")')).toBe(true)
    expect(await driver.findElement(By.id("plain")).getAttribute("value")).toBe("one\ntwo\nthree")
})

test("visual x removes the selection like d and Undo restores it", async () => {
    const driver = await getDriver()
    await openEditor(driver, "rich")
    const before = await driver.executeScript<string>(`
        const editor = document.getElementById("rich")
        const text = editor.querySelector("strong").firstChild
        document.getSelection().setBaseAndExtent(text, 5, text, 5)
        return editor.innerHTML
    `)
    await driver.actions().sendKeys("v").perform()
    await driver.actions().sendKeys("h", "h", "h", "h", "h").perform()
    await driver.actions().sendKeys("x").perform()
    expect(await driver.executeScript<string>('return document.getElementById("rich").innerHTML'))
        .toBe('<h2>Title</h2><p><strong><br></strong></p><p><em>omega</em></p>')
    expect(await driver.executeScript<boolean>('return document.execCommand("undo")')).toBe(true)
    expect(await driver.executeScript<string>('return document.getElementById("rich").innerHTML')).toBe(before)
})

test("linewise x removes one rich-text block and Undo restores its markup", async () => {
    const driver = await getDriver()
    await openEditor(driver, "rich")
    const before = await driver.executeScript<string>(`
        const editor = document.getElementById("rich")
        const text = editor.querySelector("strong").firstChild
        document.getSelection().setBaseAndExtent(text, 2, text, 2)
        return editor.innerHTML
    `)
    await driver.actions().sendKeys("V").perform()
    await driver.actions().sendKeys("x").perform()
    expect(await driver.executeScript<string>('return document.getElementById("rich").innerHTML'))
        .toBe('<h2>Title</h2><p><em>omega</em></p>')
    expect(await driver.executeScript<boolean>('return document.execCommand("undo")')).toBe(true)
    expect(await driver.executeScript<string>('return document.getElementById("rich").innerHTML')).toBe(before)
})
