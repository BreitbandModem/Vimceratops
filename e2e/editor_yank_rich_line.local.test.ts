import { createServer } from "http"
import { AddressInfo } from "net"
import { By, Key } from "selenium-webdriver"
import { Driver } from "selenium-webdriver/firefox"
import { getDriver, quitDrivers } from "./utils"

jest.setTimeout(35000)

const server = createServer((_request, response) => {
    response.setHeader("Content-Type", "text/html")
    response.end('<!doctype html><div contenteditable="true" id="editor"><h2>Title</h2><p><strong>alpha</strong> beta</p><p>omega</p></div>')
})
beforeAll(async () => {
    await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve))
})
afterAll(async () => {
    await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()))
})
afterEach(quitDrivers)

async function openEditor(driver: Driver): Promise<string> {
    const url = await driver.getCurrentUrl()
    await driver.executeScript(`
        return (async () => {
            await tri.excmds.yank("baseline")
            await tri.config.set("imaps", "<F8>", "mode input")
            await tri.config.set("inputmaps", "y", "vim.operator_start y")
            await tri.config.set("inputmaps", "Y", "vim.yank_to_line_end")
        })()
    `)
    await driver.get(`http://127.0.0.1:${(server.address() as AddressInfo).port}/`)
    await driver.findElement(By.id("editor")).click()
    await driver.actions().sendKeys(Key.F8).perform()
    return url
}
async function clipboard(driver: Driver, url: string): Promise<string> {
    await driver.get(url)
    // The content script needs a moment after navigation before tri exists.
    await driver.wait(() => driver.executeScript<boolean>("return Boolean(window.tri)"), 10000)
    return driver.executeScript<string>('return tri.excmds.getclip()')
}

test("yy copies the whole rich-text paragraph and leaves the caret in place", async () => {
    const driver = await getDriver()
    const url = await openEditor(driver)
    const before = await driver.executeScript<string>(`
        const editor = document.getElementById("editor")
        const text = editor.querySelector("strong").firstChild
        document.getSelection().setBaseAndExtent(text, 2, text, 2)
        return editor.innerHTML
    `)
    await driver.actions().sendKeys("y").perform()
    await driver.actions().sendKeys("y").perform()
    expect(await driver.executeScript<[number, string]>(`
        const editor = document.getElementById("editor")
        return [document.getSelection().anchorOffset, editor.innerHTML]
    `)).toEqual([2, before])
    expect(await clipboard(driver, url)).toBe("alpha beta\n")
})

test("Y copies from inside formatted text to the paragraph end", async () => {
    const driver = await getDriver()
    const url = await openEditor(driver)
    await driver.executeScript(`
        const text = document.querySelector("#editor strong").firstChild
        document.getSelection().setBaseAndExtent(text, 2, text, 2)
    `)
    await driver.actions().sendKeys("Y").perform()
    expect(await clipboard(driver, url)).toBe("pha beta")
})
