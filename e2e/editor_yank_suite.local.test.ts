import { createServer } from "http"
import { AddressInfo } from "net"
import { By, Key } from "selenium-webdriver"
import { Driver } from "selenium-webdriver/firefox"
import { getDriver, quitDrivers } from "./utils"

jest.setTimeout(35000)

const server = createServer((_request, response) => {
    response.setHeader("Content-Type", "text/html")
    response.end('<!doctype html><div contenteditable="true" id="rich"><h2>Title</h2><p><strong>alpha</strong></p><p>omega</p></div><textarea id="plain"></textarea>')
})
beforeAll(async () => {
    await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve))
})
afterAll(async () => {
    await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()))
})
afterEach(quitDrivers)

async function openEditor(driver: Driver, id: string): Promise<string> {
    const extensionUrl = await driver.getCurrentUrl()
    await driver.executeScript(`
        return (async () => {
            await tri.excmds.yank("baseline")
            await tri.config.set("imaps", "<F8>", "mode input")
            await tri.config.set("inputmaps", "y", "vim.operator_start y")
            await tri.config.set("inputmaps", "Y", "vim.yank_to_line_end")
            await tri.config.set("inputmaps", "V", "vim.visual_line_start")
            await tri.config.set("inputmodeblockunmapped", "true")
        })()
    `)
    await driver.get(`http://127.0.0.1:${(server.address() as AddressInfo).port}/`)
    await driver.findElement(By.id(id)).click()
    await driver.actions().sendKeys(Key.F8).perform()
    return extensionUrl
}
async function clipboard(driver: Driver, extensionUrl: string) {
    await driver.get(extensionUrl)
    // The content script needs a moment after navigation before tri exists.
    await driver.wait(() => driver.executeScript<boolean>("return Boolean(window.tri)"), 10000)
    return driver.executeScript<string>('return tri.excmds.getclip()')
}

test("yiw copies the word without changing text or caret", async () => {
    const driver = await getDriver()
    const url = await openEditor(driver, "plain")
    await driver.executeScript(`
        const editor = document.getElementById("plain")
        editor.value = "one two three"
        editor.setSelectionRange(5, 5)
    `)
    await driver.actions().sendKeys("y").perform()
    await driver.actions().sendKeys("i", "w").perform()
    expect(await driver.executeScript<[number, number, string]>(`
        const editor = document.getElementById("plain")
        return [editor.selectionStart, editor.selectionEnd, editor.value]
    `)).toEqual([5, 5, "one two three"])
    expect(await clipboard(driver, url)).toBe("two")
})

test("yaw copies adjacent whitespace as well", async () => {
    const driver = await getDriver()
    const url = await openEditor(driver, "plain")
    await driver.executeScript(`
        const editor = document.getElementById("plain")
        editor.value = "one two three"
        editor.setSelectionRange(5, 5)
    `)
    await driver.actions().sendKeys("y").perform()
    await driver.actions().sendKeys("a", "w").perform()
    expect(await clipboard(driver, url)).toBe("two ")
})

test("yy copies the whole logical textarea line with its newline", async () => {
    const driver = await getDriver()
    const url = await openEditor(driver, "plain")
    await driver.executeScript(`
        const editor = document.getElementById("plain")
        editor.value = "one\\ntwo\\nthree"
        editor.setSelectionRange(5, 5)
    `)
    await driver.actions().sendKeys("y").perform()
    await driver.actions().sendKeys("y").perform()
    expect(await clipboard(driver, url)).toBe("two\n")
})

test("Y copies from the caret to the line end, without a newline", async () => {
    const driver = await getDriver()
    const url = await openEditor(driver, "plain")
    await driver.executeScript(`
        const editor = document.getElementById("plain")
        editor.value = "one\\ntwo\\nthree"
        editor.setSelectionRange(5, 5)
    `)
    await driver.actions().sendKeys("Y").perform()
    expect(await clipboard(driver, url)).toBe("wo")
})

test("linewise visual y copies a rich-text block without modifying it", async () => {
    const driver = await getDriver()
    const url = await openEditor(driver, "rich")
    const html = await driver.executeScript<string>(`
        const editor = document.getElementById("rich")
        const text = editor.querySelector("strong").firstChild
        document.getSelection().setBaseAndExtent(text, 2, text, 2)
        return editor.innerHTML
    `)
    await driver.actions().sendKeys("V").perform()
    await driver.actions().sendKeys("y").perform()
    expect(await driver.executeScript<string>('return document.getElementById("rich").innerHTML')).toBe(html)
    expect(await clipboard(driver, url)).toBe("alpha\n")
})
