import { createServer } from "http"
import { AddressInfo } from "net"
import { By, Key } from "selenium-webdriver"
import { Driver } from "selenium-webdriver/firefox"
import { getDriver, quitDrivers } from "./utils"

jest.setTimeout(35000)

const server = createServer((_request, response) => {
    response.setHeader("Content-Type", "text/html")
    response.end('<!doctype html><div contenteditable="true" id="rich"><strong>bold </strong>word<em> italic</em></div><textarea id="plain"></textarea>')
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
            await tri.config.set("inputmaps", "u", "vim.undo")
            await tri.config.set("inputmaps", "<F10>", "vim.redo")
        })()
    `)
    await driver.get(`http://127.0.0.1:${(server.address() as AddressInfo).port}/`)
    await driver.findElement(By.id(id)).click()
    await driver.actions().sendKeys(Key.F8).perform()
}

test("u and redo restore a textarea edit without losing focus", async () => {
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
    await driver.actions().sendKeys("u").perform()
    expect(await driver.findElement(By.id("plain")).getAttribute("value")).toBe("hello world")
    // Native undo restores the selection that preceded the deletion. In
    // normal mode that must become a plain caret at the restored range's
    // start, as Vim leaves it, not a lingering visual range.
    expect(await driver.executeScript<[number, number]>(`
        const editor = document.getElementById("plain")
        return [editor.selectionStart, editor.selectionEnd]
    `)).toEqual([6, 6])
    await driver.actions().sendKeys(Key.F10).perform()
    expect(await driver.findElement(By.id("plain")).getAttribute("value")).toBe("hello ")
    expect(await driver.executeScript<boolean>('return document.activeElement?.id === "plain"')).toBe(true)
})

test("u and redo restore rich-text markup and reapply the deletion", async () => {
    const driver = await getDriver()
    await openEditor(driver, "rich")
    const before = await driver.executeScript<string>(`
        const editor = document.getElementById("rich")
        const word = editor.childNodes[1]
        document.getSelection().setBaseAndExtent(word, 0, word, 0)
        return editor.innerHTML
    `)
    await driver.actions().sendKeys("v").perform()
    await driver.actions().sendKeys("l", "l", "l", "l", "d").perform()
    const deleted = await driver.executeScript<string>('return document.getElementById("rich").innerHTML')
    expect(deleted).not.toBe(before)
    await driver.actions().sendKeys("u").perform()
    expect(await driver.executeScript<string>('return document.getElementById("rich").innerHTML')).toBe(before)
    expect(await driver.executeScript<{ collapsed: boolean; offset: number }>(`
        const selection = document.getSelection()
        return { collapsed: selection.isCollapsed, offset: selection.anchorOffset }
    `)).toEqual({ collapsed: true, offset: 0 })
    await driver.actions().sendKeys(Key.F10).perform()
    expect(await driver.executeScript<string>('return document.getElementById("rich").innerHTML')).toBe(deleted)
})
