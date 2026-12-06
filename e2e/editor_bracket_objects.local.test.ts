import { Driver } from "selenium-webdriver/firefox"
import { getDriver, quitDrivers } from "./utils"
import { EditorPages, openEditorPage, setEditorConfig } from "./editor_fixture"

jest.setTimeout(35000)

// ib and ab select inside or around the nearest pair of (), {} or [],
// nested by type - a deliberate superset of Vim, whose ib/ab are
// aliases for i(/a( only and whose braces are the separate iB/aB.
// They work as operator motions (dib, cib) and as visual selections
// (vib, vab).

const pages = new EditorPages({
    "/rich": '<div contenteditable="true" id="editor"><p>keep (old) and {curly} and [square]</p><p>a (b (c) d) e</p><p>(a [b] c)</p><p>go (x) now</p></div>',
    "/plain": '<textarea id="editor"></textarea>',
})

beforeAll(() => pages.listen())
afterAll(() => pages.close())
afterEach(quitDrivers)

async function openEditor(driver: Driver, path: string) {
    await setEditorConfig(driver, {
        v: "mode editorvisual",
        d: "vim.operator_start d",
        c: "vim.operator_start c",
    })
    await openEditorPage(driver, pages.url(`/${path}`), "editor")
}

const place = (driver: Driver, paragraph: number, offset: number) => driver.executeScript(`
    const text = document.querySelectorAll("#editor p")[${paragraph}].firstChild
    document.getSelection().setBaseAndExtent(text, ${offset}, text, ${offset})
    return true
`)

const selectedText = (driver: Driver) => driver.executeScript<string>(
    'return document.getSelection().toString()')

test("ib selects inside whichever of (), {} or [] encloses the caret", async () => {
    const driver = await getDriver()
    await openEditor(driver, "rich")
    await place(driver, 0, 6)
    await driver.actions().sendKeys("v").perform()
    await driver.actions().sendKeys("i", "b").perform()
    expect(await selectedText(driver)).toBe("old")
    await place(driver, 0, 16)
    await driver.actions().sendKeys("v").perform()
    await driver.actions().sendKeys("i", "b").perform()
    expect(await selectedText(driver)).toBe("curly")
    await place(driver, 0, 28)
    await driver.actions().sendKeys("v").perform()
    await driver.actions().sendKeys("i", "b").perform()
    expect(await selectedText(driver)).toBe("square")
})

test("ab includes the brackets", async () => {
    const driver = await getDriver()
    await openEditor(driver, "rich")
    await place(driver, 0, 6)
    await driver.actions().sendKeys("v").perform()
    await driver.actions().sendKeys("a", "b").perform()
    expect(await selectedText(driver)).toBe("(old)")
})

test("ib picks the innermost pair of nested brackets", async () => {
    const driver = await getDriver()
    await openEditor(driver, "rich")
    await place(driver, 1, 5)
    await driver.actions().sendKeys("v").perform()
    await driver.actions().sendKeys("i", "b").perform()
    expect(await selectedText(driver)).toBe("c")
    await place(driver, 1, 9)
    await driver.actions().sendKeys("v").perform()
    await driver.actions().sendKeys("i", "b").perform()
    expect(await selectedText(driver)).toBe("b (c) d")
})

test("mixed bracket types nest by their own kind", async () => {
    const driver = await getDriver()
    await openEditor(driver, "rich")
    await place(driver, 2, 2)
    await driver.actions().sendKeys("v").perform()
    await driver.actions().sendKeys("i", "b").perform()
    expect(await selectedText(driver)).toBe("a [b] c")
    await place(driver, 2, 4)
    await driver.actions().sendKeys("v").perform()
    await driver.actions().sendKeys("i", "b").perform()
    expect(await selectedText(driver)).toBe("b")
})

test("ib selects inside the next pair on the line", async () => {
    const driver = await getDriver()
    await openEditor(driver, "rich")
    await place(driver, 3, 0)
    await driver.actions().sendKeys("v").perform()
    await driver.actions().sendKeys("i", "b").perform()
    expect(await selectedText(driver)).toBe("x")
})

test("dib removes the bracket contents and keeps the brackets", async () => {
    const driver = await getDriver()
    await openEditor(driver, "rich")
    await place(driver, 0, 16)
    await driver.actions().sendKeys("d").perform()
    await driver.wait(
        () => driver.executeScript<boolean>(
            'return document.documentElement.dataset.vimceratopsFieldMode === "operator"',
        ),
        5000,
        "Timed out waiting for the operator mode",
    )
    await driver.actions().sendKeys("i", "b").perform()
    await driver.wait(
        () => driver.executeScript<boolean>(
            'return document.documentElement.dataset.vimceratopsFieldMode === "normal"',
        ),
        5000,
        "Timed out waiting for normal mode",
    )
    await driver.wait(
        async () => (await driver.executeScript<string>(
            'return document.querySelectorAll("#editor p")[0].textContent',
        )) === "keep (old) and {} and [square]",
        5000,
        "Timed out waiting for the bracket content to be deleted",
    )
    expect(await driver.executeScript<string>('return document.querySelectorAll("#editor p")[0].textContent'))
        .toBe("keep (old) and {} and [square]")
})

test("ib works in textareas", async () => {
    const driver = await getDriver()
    await openEditor(driver, "plain")
    await driver.executeScript(`
        const editor = document.getElementById("editor")
        editor.value = "f(x) + g[y]"
        editor.setSelectionRange(2, 2)
        return true
    `)
    await driver.actions().sendKeys("v").perform()
    await driver.actions().sendKeys("i", "b").perform()
    expect(await selectedText(driver)).toBe("x")
    await driver.actions().sendKeys("v").perform()
    await driver.actions().sendKeys("a", "b").perform()
    expect(await selectedText(driver)).toBe("(x)")
})
