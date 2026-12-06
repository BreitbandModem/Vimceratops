import { createServer } from "http"
import { AddressInfo } from "net"
import { By, Key } from "selenium-webdriver"
import { Driver } from "selenium-webdriver/firefox"
import { getDriver, quitDrivers } from "./utils"

jest.setTimeout(35000)

const server = createServer((_request, response) => {
    response.setHeader("Content-Type", "text/html")
    response.end('<!doctype html><div contenteditable="true" id="rich"><span>foo</span>.<a href="#">bar</a> baz</div><textarea id="plain"></textarea>')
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
        })()
    `)
    await driver.get(`http://127.0.0.1:${(server.address() as AddressInfo).port}/`)
    await driver.findElement(By.id(id)).click()
    await driver.actions().sendKeys(Key.F8).perform()
}

test("visual w/b extend and reverse a textarea selection at Vim word starts", async () => {
    const driver = await getDriver()
    await openEditor(driver, "plain")
    await driver.executeScript(`
        const editor = document.getElementById("plain")
        editor.value = "foo.bar baz"
        editor.setSelectionRange(1, 1)
    `)
    const selection = () => driver.executeScript<[number, number, string]>(`
        const editor = document.getElementById("plain")
        return [editor.selectionStart, editor.selectionEnd, editor.selectionDirection]
    `)
    await driver.actions().sendKeys("v").perform()
    for (const [key, expected] of [
        ["w", [1, 3, "forward"]], ["w", [1, 4, "forward"]],
        ["b", [1, 3, "forward"]], ["b", [0, 1, "backward"]],
    ] as Array<[string, [number, number, string]]>) {
        await driver.actions().sendKeys(key).perform()
        expect(await selection()).toEqual(expected)
    }
    expect(await driver.findElement(By.id("plain")).getAttribute("value")).toBe("foo.bar baz")
})

test("visual w/b keep the DOM anchor through styled punctuation and links", async () => {
    const driver = await getDriver()
    await openEditor(driver, "rich")
    const html = await driver.executeScript<string>(`
        const editor = document.getElementById("rich")
        const text = editor.querySelector("span").firstChild
        document.getSelection().setBaseAndExtent(text, 1, text, 1)
        return editor.innerHTML
    `)
    await driver.actions().sendKeys("v").perform()
    for (const [key, selected] of [
        ["w", "oo"], ["w", "oo."], ["b", "oo"], ["b", "f"],
    ]) {
        await driver.actions().sendKeys(key).perform()
        expect(await driver.executeScript<string>('return document.getSelection().toString()')).toBe(selected)
    }
    expect(await driver.executeScript<string>('return document.getElementById("rich").innerHTML')).toBe(html)
})
