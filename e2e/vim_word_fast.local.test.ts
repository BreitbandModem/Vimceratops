import { createServer } from "http"
import { AddressInfo } from "net"
import { By, Key } from "selenium-webdriver"
import { Driver } from "selenium-webdriver/firefox"
import { getDriver, quitDrivers } from "./utils"

jest.setTimeout(35000)

const large = Array.from({ length: 200 }, (_, i) => `<span>word${i} </span>`).join("")
const server = createServer((request, response) => {
    response.setHeader("Content-Type", "text/html")
    const markup = request.url === "/inline"
        ? '<span>foo</span>.<a href="#">bar</a> baz'
        : request.url === "/blocks"
            ? "<p>foo</p><p>bar</p>"
            : large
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
            await tri.config.set("inputmaps", "w", "vim.forward_word")
            await tri.config.set("inputmaps", "b", "vim.backward_word")
        })()
    `)
    await driver.get(`http://127.0.0.1:${(server.address() as AddressInfo).port}/${path}`)
    await driver.findElement(By.id("editor")).click()
    await driver.actions().sendKeys(Key.F8).perform()
}

const caret = (driver: Driver) => driver.executeScript<[string, number]>(`
    const selection = document.getSelection()
    return [selection.anchorNode.textContent, selection.anchorOffset]
`)

test("w/b stop on punctuation and formatted inline word starts", async () => {
    const driver = await getDriver()
    await openEditor(driver, "inline")
    const html = await driver.executeScript<string>(`
        const editor = document.getElementById("editor")
        const text = editor.querySelector("span").firstChild
        document.getSelection().setBaseAndExtent(text, 1, text, 1)
        return editor.innerHTML
    `)
    for (const [key, expected] of [
        ["w", [".", 0]], ["w", ["bar", 0]], ["w", [" baz", 1]],
        ["b", ["bar", 0]], ["b", [".", 0]], ["b", ["foo", 0]],
    ] as Array<[string, [string, number]]>) {
        await driver.actions().sendKeys(key).perform()
        expect(await caret(driver)).toEqual(expected)
    }
    expect(await driver.executeScript<string>('return document.getElementById("editor").innerHTML')).toBe(html)
})

test("w/b cross paragraph boundaries without changing markup", async () => {
    const driver = await getDriver()
    await openEditor(driver, "blocks")
    const html = await driver.executeScript<string>(`
        const editor = document.getElementById("editor")
        const first = editor.firstElementChild.firstChild
        document.getSelection().setBaseAndExtent(first, 1, first, 1)
        return editor.innerHTML
    `)
    await driver.actions().sendKeys("w").perform()
    expect(await caret(driver)).toEqual(["bar", 0])
    await driver.actions().sendKeys("b").perform()
    expect(await caret(driver)).toEqual(["foo", 0])
    expect(await driver.executeScript<string>('return document.getElementById("editor").innerHTML')).toBe(html)
})

test("word motions avoid a full rich-editor scan on every key", async () => {
    const driver = await getDriver()
    await openEditor(driver, "large")
    await driver.executeScript(`
        const editor = document.getElementById("editor")
        const text = editor.children[120].firstChild
        document.getSelection().setBaseAndExtent(text, 3, text, 3)
    `)
    const start = Date.now()
    await driver.actions().sendKeys("wwwwwwbbbbbb").perform()
    expect(Date.now() - start).toBeLessThan(1200)
    expect(await caret(driver)).toEqual(["word120 ", 0])
    expect(await driver.executeScript<string>('return document.getElementById("editor").innerHTML')).toBe(large)
})
