import { createServer } from "http"
import { AddressInfo } from "net"
import { By, Key } from "selenium-webdriver"
import { Driver } from "selenium-webdriver/firefox"
import { getDriver, quitDrivers } from "./utils"

jest.setTimeout(35000)

const zwsp = "​"

// ProseMirror-style structure: hard breaks, a managed trailingBreak and a
// zero-width space placeholder (ProseMirror's Firefox caret hack).
const richHtml = `<p><strong>1. Problem</strong><br>Producers can declare.</p>` +
    `<p><strong>4. Visualization</strong><br>Board with data<br><br class="ProseMirror-trailingBreak">${zwsp}</p>` +
    `<p><br class="ProseMirror-trailingBreak"></p>` +
    `<h1>5. Translation needed - i18n<br><br class="ProseMirror-trailingBreak">${zwsp}</h1>` +
    `<ul><li><p>rows: material group</p></li><li><p>thickness</p></li></ul>`

const server = createServer((_request, response) => {
    response.setHeader("Content-Type", "text/html; charset=utf-8")
    response.end(`<!doctype html><div contenteditable="true" id="rich">${richHtml}</div>`)
})
beforeAll(async () => {
    await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve))
})
afterAll(async () => {
    await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()))
})
afterEach(quitDrivers)

async function open(driver: Driver) {
    await driver.executeScript(`
        return (async () => {
            await tri.config.set("imaps", "<F8>", "mode input")
            await tri.config.set("inputmaps", "d", "vim.operator_start d")
            await tri.config.set("inputmaps", "D", "vim.delete_to_line_end")
            await tri.config.set("inputmaps", "x", "vim.delete_under_caret")
            await tri.config.set("inputmaps", "V", "vim.visual_line_start")
            await tri.config.set("inputmaps", "q", "vim.visual_inside_paragraph")
            await tri.config.set("inputmodeblockunmapped", "true")
        })()
    `)
    await driver.get(`http://127.0.0.1:${(server.address() as AddressInfo).port}/`)
    await driver.findElement(By.id("rich")).click()
    await driver.actions().sendKeys(Key.F8).perform()
}

/** Put the caret on the empty line after a trailing hard break, before the
 * zero-width space placeholder. */
async function caretOnTrailingLine(driver: Driver) {
    await driver.executeScript(`
        const zwsp = "​"
        const p = [...document.querySelectorAll("#rich p")].find(p => p.textContent.includes("Board"))
        const offset = [...p.childNodes].findIndex(n => n.nodeType === 3 && n.textContent === zwsp)
        document.getSelection().setBaseAndExtent(p, offset, p, offset)
    `)
}

async function state(driver: Driver) {
    return driver.executeScript<{ html: string; collapsed: boolean }>(`
        const e = document.getElementById("rich")
        return { html: e.innerHTML, collapsed: document.getSelection().isCollapsed }
    `)
}

test("D and x decline on a trailing placeholder line without touching it", async () => {
    const driver = await getDriver()
    await open(driver)
    const before = await state(driver)
    await caretOnTrailingLine(driver)
    await driver.actions().sendKeys("D").perform()
    await driver.actions().sendKeys("x").perform()
    const after = await state(driver)
    expect(after.html).toBe(before.html)
    expect(after.collapsed).toBe(true)
})

test("D deletes only the visible line rest and keeps hard breaks", async () => {
    const driver = await getDriver()
    await open(driver)
    await driver.executeScript(`
        const p = [...document.querySelectorAll("#rich p")].find(p => p.textContent.includes("Board"))
        const text = [...p.childNodes].find(n => n.nodeType === 3 && n.textContent.includes("Board"))
        document.getSelection().setBaseAndExtent(text, 3, text, 3)
    `)
    await driver.actions().sendKeys("D").perform()
    expect(await driver.executeScript<string>('return [...document.querySelectorAll("#rich p")].find(p => p.textContent.includes("4. Visualization")).innerHTML'))
        .toBe(`<strong>4. Visualization</strong><br>Boa<br><br class="ProseMirror-trailingBreak">${zwsp}`)
})

test("dd removes only the hard-break line, not its paragraph", async () => {
    const driver = await getDriver()
    await open(driver)
    await driver.executeScript(`
        const p = [...document.querySelectorAll("#rich p")].find(p => p.textContent.includes("Board"))
        const text = [...p.childNodes].find(n => n.nodeType === 3 && n.textContent.includes("Board"))
        document.getSelection().setBaseAndExtent(text, 3, text, 3)
    `)
    await driver.actions().sendKeys("d").perform()
    await driver.actions().sendKeys("d").perform()
    const paragraphs = await driver.executeScript<string>('return [...document.querySelectorAll("#rich p")].map(p => p.textContent).join("|")')
    expect(paragraphs).not.toContain("Board")
    expect(paragraphs).toContain("4. Visualization")
    expect(await driver.executeScript<string>('return [...document.querySelectorAll("#rich h1")].map(h => h.textContent).join("")'))
        .toContain("5. Translation")
})

test("V selects and deletes one hard-break line", async () => {
    const driver = await getDriver()
    await open(driver)
    await driver.executeScript(`
        const p = [...document.querySelectorAll("#rich p")].find(p => p.textContent.includes("Board"))
        const text = [...p.childNodes].find(n => n.nodeType === 3 && n.textContent.includes("Board"))
        document.getSelection().setBaseAndExtent(text, 3, text, 3)
    `)
    await driver.actions().sendKeys("V").perform()
    const selected = await driver.executeScript<string>('return document.getSelection().toString()')
    expect(selected).toContain("Board with data")
    expect(selected).not.toContain("4. Visualization")
    await driver.actions().sendKeys("d").perform()
    const paragraphs = await driver.executeScript<string>('return [...document.querySelectorAll("#rich p")].map(p => p.textContent).join("|")')
    expect(paragraphs).not.toContain("Board")
    expect(paragraphs).toContain("4. Visualization")
})

test("ip stops at the next web paragraph", async () => {
    const driver = await getDriver()
    await open(driver)
    await driver.executeScript(`
        const p = [...document.querySelectorAll("#rich p")].find(p => p.textContent.includes("Producers"))
        const text = [...p.childNodes].find(n => n.nodeType === 3 && n.textContent.includes("Producers"))
        document.getSelection().setBaseAndExtent(text, 3, text, 3)
    `)
    await driver.actions().sendKeys("q").perform()
    const selected = await driver.executeScript<string>('return document.getSelection().toString()')
    expect(selected).toContain("1. Problem")
    expect(selected).toContain("Producers")
    expect(selected).not.toContain("4. Visualization")
})
