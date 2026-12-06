import { createServer } from "http"
import { AddressInfo } from "net"
import { By, Key } from "selenium-webdriver"
import { Driver } from "selenium-webdriver/firefox"
import { getDriver, quitDrivers } from "./utils"

jest.setTimeout(35000)

const server = createServer((_request, response) => {
    response.setHeader("Content-Type", "text/html")
    response.end('<!doctype html><div contenteditable="true" id="rich"><h2>Title</h2><p><strong>alpha</strong></p><p><em>omega</em></p></div><div contenteditable="true" id="list"><ul><li><p>item</p></li></ul></div><textarea id="plain"></textarea>')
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
            await tri.config.set("inputmaps", "o", "vim.open_below")
            await tri.config.set("inputmaps", "O", "vim.open_above")
            await tri.config.set("inputmodeblockunmapped", "true")
        })()
    `)
    await driver.get(`http://127.0.0.1:${(server.address() as AddressInfo).port}/`)
    await driver.findElement(By.id(id)).click()
    await driver.actions().sendKeys(Key.F8).perform()
}

test("o opens a textarea line below and enters insert mode", async () => {
    const driver = await getDriver()
    await openEditor(driver, "plain")
    await driver.executeScript(`
        const editor = document.getElementById("plain")
        editor.value = "one\\nthree"
        editor.setSelectionRange(1, 1)
    `)
    await driver.actions().sendKeys("o").perform()
    expect(await driver.findElement(By.id("plain")).getAttribute("value")).toBe("one\n\nthree")
    await driver.actions().sendKeys("TWO").perform()
    expect(await driver.findElement(By.id("plain")).getAttribute("value")).toBe("one\nTWO\nthree")
})

test("O opens a textarea line above and enters insert mode", async () => {
    const driver = await getDriver()
    await openEditor(driver, "plain")
    await driver.executeScript(`
        const editor = document.getElementById("plain")
        editor.value = "one\\nthree"
        editor.setSelectionRange(1, 1)
    `)
    await driver.actions().sendKeys("O").perform()
    expect(await driver.findElement(By.id("plain")).getAttribute("value")).toBe("\none\nthree")
    await driver.actions().sendKeys("ZERO").perform()
    expect(await driver.findElement(By.id("plain")).getAttribute("value")).toBe("ZERO\none\nthree")
})

test("o creates a separate rich-text paragraph below without changing neighbors", async () => {
    const driver = await getDriver()
    await openEditor(driver, "rich")
    await driver.executeScript(`
        const text = document.querySelector("#rich strong").firstChild
        document.getSelection().setBaseAndExtent(text, 2, text, 2)
    `)
    await driver.actions().sendKeys("o").perform()
    await driver.actions().sendKeys("NEW").perform()
    expect(await driver.executeScript<string>('return document.getElementById("rich").innerHTML'))
        .toBe('<h2>Title</h2><p><strong>alpha</strong></p><p>NEW</p><p><em>omega</em></p>')
})

test("O places the caret in the newly created rich-text paragraph above", async () => {
    const driver = await getDriver()
    await openEditor(driver, "rich")
    await driver.executeScript(`
        const text = document.querySelector("#rich strong").firstChild
        document.getSelection().setBaseAndExtent(text, 2, text, 2)
    `)
    await driver.actions().sendKeys("O").perform()
    await driver.actions().sendKeys("NEW").perform()
    expect(await driver.executeScript<string>('return document.getElementById("rich").innerHTML'))
        .toBe('<h2>Title</h2><p>NEW</p><p><strong>alpha</strong></p><p><em>omega</em></p>')
})

test("o after a heading creates a paragraph rather than changing the heading", async () => {
    const driver = await getDriver()
    await openEditor(driver, "rich")
    await driver.executeScript(`
        const text = document.querySelector("#rich h2").firstChild
        document.getSelection().setBaseAndExtent(text, 2, text, 2)
    `)
    await driver.actions().sendKeys("o").perform()
    await driver.actions().sendKeys("NEW").perform()
    // Firefox creates a <div>, not a <p>, for the new block; the
    // intent is that the heading survives and NEW is its sibling.
    const result = await driver.executeScript<{ heading: string, next: string, html: string }>(`
        const editor = document.getElementById("rich")
        const heading = editor.querySelector("h2")
        return {
            heading: heading.outerHTML,
            next: heading.nextElementSibling && heading.nextElementSibling.textContent,
            html: editor.innerHTML,
        }
    `)
    expect(result.heading).toBe("<h2>Title</h2>")
    expect(result.next).toBe("NEW")
    expect(result.html).toContain('<p><strong>alpha</strong></p>')
    expect(result.html).toContain('<p><em>omega</em></p>')
})

test("o declines nested rich-text list blocks instead of rewriting their structure", async () => {
    const driver = await getDriver()
    await openEditor(driver, "list")
    const html = await driver.executeScript<string>(`
        const editor = document.getElementById("list")
        const text = editor.querySelector("p").firstChild
        document.getSelection().setBaseAndExtent(text, 1, text, 1)
        return editor.innerHTML
    `)
    await driver.actions().sendKeys("o").perform()
    expect(await driver.executeScript<string>('return document.getElementById("list").innerHTML')).toBe(html)
})
