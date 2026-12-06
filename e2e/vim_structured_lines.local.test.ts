import { createServer } from "http"
import { AddressInfo } from "net"
import { By, Key } from "selenium-webdriver"
import { Driver } from "selenium-webdriver/firefox"
import { getDriver, quitDrivers } from "./utils"

jest.setTimeout(35000)

const server = createServer((request, response) => {
    response.setHeader("Content-Type", "text/html")
    const markup = request.url === "/heading"
        ? '<h2>Heading</h2><p><br></p><p>tail</p>'
        : '<p>above</p><p><a href="#">linked</a> here</p>'
    response.end(`<div id="editor" contenteditable="true">${markup}</div>`)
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
            await tri.config.set("inputmaps", "j", "vim.next_line")
            await tri.config.set("inputmaps", "k", "vim.previous_line")
        })()
    `)
    await driver.get(`http://127.0.0.1:${(server.address() as AddressInfo).port}/${path}`)
    await driver.findElement(By.id("editor")).click()
    await driver.actions().sendKeys(Key.F8).perform()
}

test("k from an empty paragraph reaches the heading above", async () => {
    const driver = await getDriver()
    await openEditor(driver, "heading")
    const html = await driver.executeScript<string>(`
        const editor = document.getElementById("editor")
        const empty = editor.children[1]
        document.getSelection().setBaseAndExtent(empty, 0, empty, 0)
        return editor.innerHTML
    `)
    await driver.actions().sendKeys("k").perform()
    expect(await driver.executeScript<string>(
        'return document.getSelection().anchorNode.textContent',
    )).toBe("Heading")
    await driver.actions().sendKeys("j").perform()
    expect(await driver.executeScript<string>(
        'return document.getSelection().anchorNode.nodeName',
    )).toBe("P")
    expect(await driver.executeScript<string>('return document.getElementById("editor").innerHTML')).toBe(html)
})

test("k from a hyperlink reaches the preceding paragraph", async () => {
    const driver = await getDriver()
    await openEditor(driver, "link")
    const html = await driver.executeScript<string>(`
        const editor = document.getElementById("editor")
        const linked = editor.children[1].querySelector("a").firstChild
        document.getSelection().setBaseAndExtent(linked, 2, linked, 2)
        return editor.innerHTML
    `)
    await driver.actions().sendKeys("k").perform()
    expect(await driver.executeScript<string>(
        'return document.getSelection().anchorNode.textContent',
    )).toBe("above")
    expect(await driver.executeScript<string>('return document.getElementById("editor").innerHTML')).toBe(html)
})
