import { createServer } from "http"
import { AddressInfo } from "net"
import { By, Key } from "selenium-webdriver"
import { Driver } from "selenium-webdriver/firefox"
import { getDriver, quitDrivers } from "./utils"

jest.setTimeout(35000)

const server = createServer((request, response) => {
    response.setHeader("Content-Type", "text/html; charset=utf-8")
    const markup = request.url === "/rich"
        ? '<div contenteditable="true" id="editor"><p>start <strong>(outer </strong><em>(inner)</em> tail)</p></div>'
        : request.url === "/multi"
            ? '<div contenteditable="true" id="editor"><p>begin (first</p><p><em>second)</em> end</p></div>'
            : '<textarea id="editor"></textarea>'
    response.end(`<!doctype html>${markup}`)
})
beforeAll(async () => {
    await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve))
})
afterAll(async () => {
    await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()))
})
afterEach(quitDrivers)

async function openEditor(driver: Driver, path: string) {
    await driver.executeScript(`
        return (async () => {
            await tri.config.set("imaps", "<F8>", "mode input")
            await tri.config.set("inputmaps", "v", "mode editorvisual")
        })()
    `)
    await driver.get(`http://127.0.0.1:${(server.address() as AddressInfo).port}/${path}`)
    await driver.findElement(By.id("editor")).click()
    await driver.actions().sendKeys(Key.F8).perform()
}

const object = (driver: Driver, prefix: string, delimiter: string) =>
    driver.actions().sendKeys(prefix, delimiter).perform()
const selected = (driver: Driver) => driver.executeScript<string>(`
    const editor = document.getElementById("editor")
    return editor.value.slice(editor.selectionStart, editor.selectionEnd)
`)

test("i( and a( choose the innermost nested pair, then its outer pair", async () => {
    const driver = await getDriver()
    await openEditor(driver, "plain")
    const value = "start (outer (inner) tail) end"
    await driver.executeScript(`
        const editor = document.getElementById("editor")
        editor.value = ${JSON.stringify(value)}
        editor.setSelectionRange(${value.indexOf("inner") + 2}, ${value.indexOf("inner") + 2})
    `)
    await driver.actions().sendKeys("v").perform()
    await object(driver, "i", "(")
    expect(await selected(driver)).toBe("inner")
    await object(driver, "a", "(")
    expect(await selected(driver)).toBe("(inner)")
    await driver.executeScript(`document.getElementById("editor").setSelectionRange(${value.indexOf("tail") + 1}, ${value.indexOf("tail") + 1})`)
    await object(driver, "i", "(")
    expect(await selected(driver)).toBe("outer (inner) tail")
    await object(driver, "a", "(")
    expect(await selected(driver)).toBe("(outer (inner) tail)")
    expect(await driver.findElement(By.id("editor")).getAttribute("value")).toBe(value)
})

test("i( skips escaped delimiters and finds the next pair on the line", async () => {
    const driver = await getDriver()
    await openEditor(driver, "plain")
    const value = String.raw`before \(literal\) and (real)`
    await driver.executeScript(`
        const editor = document.getElementById("editor")
        editor.value = ${JSON.stringify(value)}
        editor.setSelectionRange(0, 0)
    `)
    await driver.actions().sendKeys("v").perform()
    await object(driver, "i", "(")
    expect(await selected(driver)).toBe("real")
})

test('a" includes both ASCII and Jira-style curly delimiters', async () => {
    const driver = await getDriver()
    await openEditor(driver, "plain")
    const value = 'say "one" and “two”'
    await driver.executeScript(`
        const editor = document.getElementById("editor")
        editor.value = ${JSON.stringify(value)}
        editor.setSelectionRange(${value.indexOf("one") + 1}, ${value.indexOf("one") + 1})
    `)
    await driver.actions().sendKeys("v").perform()
    await object(driver, "a", '"')
    expect(await selected(driver)).toBe('"one"')
    await driver.executeScript(`document.getElementById("editor").setSelectionRange(${value.indexOf("two") + 1}, ${value.indexOf("two") + 1})`)
    await object(driver, "a", '"')
    expect(await selected(driver)).toBe("“two”")
})

test("nested parentheses select across inline formatting without changing HTML", async () => {
    const driver = await getDriver()
    await openEditor(driver, "rich")
    const html = await driver.executeScript<string>(`
        const editor = document.getElementById("editor")
        const text = editor.querySelector("em").firstChild
        document.getSelection().setBaseAndExtent(text, 3, text, 3)
        return editor.innerHTML
    `)
    await driver.actions().sendKeys("v").perform()
    await object(driver, "i", "(")
    expect(await driver.executeScript<string>('return document.getSelection().toString()')).toBe("inner")
    await object(driver, "a", "(")
    expect(await driver.executeScript<string>('return document.getSelection().toString()')).toBe("(inner)")
    await driver.executeScript(`
        const text = document.querySelector("#editor p").lastChild
        document.getSelection().setBaseAndExtent(text, 2, text, 2)
    `)
    await object(driver, "i", "(")
    expect(await driver.executeScript<string>('return document.getSelection().toString()')).toBe("outer (inner) tail")
    expect(await driver.executeScript<string>('return document.getElementById("editor").innerHTML')).toBe(html)
})

test("i( selects a pair spanning rich-text paragraphs", async () => {
    const driver = await getDriver()
    await openEditor(driver, "multi")
    const html = await driver.executeScript<string>(`
        const editor = document.getElementById("editor")
        const text = editor.querySelector("em").firstChild
        document.getSelection().setBaseAndExtent(text, 3, text, 3)
        return editor.innerHTML
    `)
    await driver.actions().sendKeys("v").perform()
    await object(driver, "i", "(")
    const value = await driver.executeScript<string>('return document.getSelection().toString()')
    expect(value).toContain("first")
    expect(value).toContain("second")
    expect(value).toContain("\n")
    expect(await driver.executeScript<string>('return document.getElementById("editor").innerHTML')).toBe(html)
})
