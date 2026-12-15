import { createServer } from "http"
import { AddressInfo } from "net"
import { By, Key } from "selenium-webdriver"
import { Driver } from "selenium-webdriver/firefox"
import { getDriver, quitDrivers, sendF8 } from "./utils"

jest.setTimeout(35000)

const server = createServer((_request, response) => {
    response.setHeader("Content-Type", "text/html")
    response.end(`<!doctype html>
        <div contenteditable="true" id="rich"><p><strong>alpha</strong></p><ul><li><p>item</p></li></ul></div>
        <div contenteditable="true" id="plainRich"><p>one</p><p>two</p></div>
        <div contenteditable="true" id="pmRich"><p>press</p><ul><li><p>rows</p></li><li><p>hem</p></li></ul></div>
        <textarea id="source"></textarea>
        <script>
            window.enterCount = 0
            window.softCount = 0
            const editors = ["rich", "plainRich", "pmRich"].map(id => document.getElementById(id))
            // Emulate an editor that reads its caret from selectionchange events
            // rather than directly from the DOM at keydown time, and that - like
            // every real editor - ignores synthetic arrow keys.
            window.pageCaret = null
            window.pageEditor = null
            document.addEventListener("selectionchange", () => {
                const selection = document.getSelection()
                for (const editor of editors) {
                    if (selection.focusNode && editor.contains(selection.focusNode)) {
                        window.pageCaret = { node: selection.focusNode, offset: selection.focusOffset }
                        window.pageEditor = editor
                        return
                    }
                }
            })
            for (const editor of editors) editor.addEventListener("keydown", event => {
                if (!window.pageCaret || window.pageEditor !== editor) return
                if (event.key !== "Enter") return
                const selection = document.getSelection()
                const node = window.pageCaret.node
                const element = node.nodeType === 1 ? node : node.parentElement
                const block = element.closest("p,h1,h2,h3,h4,h5,h6,div,li,pre,blockquote")
                event.preventDefault()
                if (event.shiftKey) {
                    // A soft line break, as a real editor inserts for Shift+Enter.
                    const br = document.createElement("br")
                    const caret = document.createRange()
                    caret.setStart(window.pageCaret.node, window.pageCaret.offset)
                    caret.collapse(true)
                    caret.insertNode(br)
                    const parent = br.parentNode
                    const index = Array.prototype.indexOf.call(parent.childNodes, br)
                    selection.setBaseAndExtent(parent, index + 1, parent, index + 1)
                    window.softCount++
                    return
                }
                window.enterCount++
                const caret = document.createRange()
                caret.setStart(window.pageCaret.node, window.pageCaret.offset)
                caret.collapse(true)
                // A ProseMirror-like editor splits list items as a whole:
                // Enter at the start of an item opens an empty item above and
                // leaves the caret with the text.
                if (editor.id === "pmRich" && element.closest("li")) {
                    const item = element.closest("li")
                    const opened = item.cloneNode(false)
                    opened.appendChild(document.createElement("p"))
                    item.before(opened)
                    return
                }
                const start = document.createRange()
                start.selectNodeContents(block)
                start.setEnd(caret.startContainer, caret.startOffset)
                const end = document.createRange()
                end.selectNodeContents(block)
                end.setStart(caret.startContainer, caret.startOffset)
                const opened = block.cloneNode(false)
                if (start.toString().length === 0) {
                    block.before(opened)
                } else {
                    opened.appendChild(end.extractContents())
                    block.after(opened)
                    selection.setBaseAndExtent(opened, 0, opened, 0)
                }
            })
        </script>`)
})
beforeAll(async () => {
    await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve))
})
afterAll(async () => {
    await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()))
})
afterEach(quitDrivers)

/** Rich commands are async (page handlers and the mutation settle signal), so
 * a key action can return from sendKeys before the DOM has settled. Poll the
 * assertion target instead of reading it once. */
async function waitForValue<T>(
    driver: Driver,
    script: string,
    expected: T,
    description: string,
): Promise<T> {
    let actual: T | undefined
    await driver.wait(async () => {
        actual = await driver.executeScript<T>(script)
        return JSON.stringify(actual) === JSON.stringify(expected)
    }, 5000, `Timed out waiting for ${description}: ${JSON.stringify(expected)}`)
    return actual as T
}

async function openEditor(
    driver: Driver,
    newline: "paragraph" | "soft" = "paragraph",
    settings: Record<string, unknown> = {},
) {
    await driver.executeScript(
        `return tri.settings.set(${JSON.stringify({
            openLineNewline: newline,
            sites: [],
            ...settings,
        })})`,
    )
    await driver.executeScript(`
        return (async () => {
            await tri.config.set("imaps", "<F8>", "mode input")
            await tri.config.set("inputmaps", "o", "vim.open_below")
            await tri.config.set("inputmaps", "O", "vim.open_above")
            await tri.config.set("inputmaps", "y", "vim.operator_start y")
            await tri.config.set("inputmaps", "V", "vim.visual_line_start")
            await tri.config.set("inputmaps", "p", "vim.put_after")
            await tri.config.set("inputmaps", "P", "vim.put_before")
            await tri.config.set("inputmodeblockunmapped", "true")
        })()
    `)
    await driver.get(`http://127.0.0.1:${(server.address() as AddressInfo).port}/`)
    await driver.findElement(By.id("rich")).click()
    await sendF8(driver)
}

test("o lets a page's Enter handler open a line in a nested list item", async () => {
    const driver = await getDriver()
    await openEditor(driver)
    await driver.executeScript(`
        const text = document.querySelector("#rich li p").firstChild
        document.getSelection().setBaseAndExtent(text, 2, text, 2)
    `)
    await driver.actions().sendKeys("o").perform()
    await driver.actions().sendKeys("NEW").perform()
    expect(await waitForValue(driver, 'return window.enterCount', 1, "enter count")).toBe(1)
    expect(await waitForValue(driver, 'return [...document.querySelectorAll("#rich li p")].map(p => p.textContent)', ["item", "NEW"], "list item texts"))
        .toEqual(["item", "NEW"])
})

test("O splits the current line and moves into the blank line above", async () => {
    const driver = await getDriver()
    await openEditor(driver)
    await driver.executeScript(`
        const text = document.querySelector("#rich li p").firstChild
        document.getSelection().setBaseAndExtent(text, 0, text, 0)
    `)
    await driver.actions().sendKeys("O").perform()
    await driver.actions().sendKeys("NEW").perform()
    expect(await waitForValue(driver, 'return window.enterCount', 1, "enter count")).toBe(1)
    expect(await waitForValue(driver, 'return [...document.querySelectorAll("#rich li p")].map(p => p.textContent)', ["NEW", "item"], "list item texts"))
        .toEqual(["NEW", "item"])
})

test("O on the first line moves up into the new blank line", async () => {
    const driver = await getDriver()
    await openEditor(driver)
    await driver.executeScript(`
        const text = document.querySelector("#rich strong").firstChild
        document.getSelection().setBaseAndExtent(text, 0, text, 0)
    `)
    await driver.actions().sendKeys("O").perform()
    await driver.actions().sendKeys("NEW").perform()
    expect(await waitForValue(driver, 'return [...document.querySelectorAll("#rich > p")].map(p => p.textContent)', ["NEW", "alpha"], "rich paragraphs"))
        .toEqual(["NEW", "alpha"])
})

test("O uses the previous line so the page caret lands in the new line", async () => {
    const driver = await getDriver()
    await openEditor(driver)
    await driver.findElement(By.id("plainRich")).click()
    await sendF8(driver)
    await driver.executeScript(`
        const text = document.querySelectorAll("#plainRich p")[1].firstChild
        document.getSelection().setBaseAndExtent(text, 1, text, 1)
    `)
    await driver.actions().sendKeys("O").perform()
    await driver.actions().sendKeys("NEW").perform()
    expect(await waitForValue(driver, 'return [...document.querySelectorAll("#plainRich > p")].map(p => p.textContent)', ["one", "NEW", "two"], "plain rich paragraphs"))
        .toEqual(["one", "NEW", "two"])
})

test("linewise P pastes into the line opened from the previous line", async () => {
    const driver = await getDriver()
    await openEditor(driver)
    await driver.findElement(By.id("source")).click()
    await sendF8(driver)
    await driver.executeScript(`
        const source = document.getElementById("source")
        source.value = "NEW"
        source.setSelectionRange(0, 0)
    `)
    await driver.actions().sendKeys("y").perform()
    await driver.actions().sendKeys("y").perform()
    await driver.findElement(By.id("plainRich")).click()
    await sendF8(driver)
    await driver.executeScript(`
        const text = document.querySelectorAll("#plainRich p")[1].firstChild
        document.getSelection().setBaseAndExtent(text, 1, text, 1)
    `)
    await driver.actions().sendKeys("P").perform()
    expect(await waitForValue(driver, 'return [...document.querySelectorAll("#plainRich > p")].map(p => p.textContent)', ["one", "NEW", "two"], "plain rich paragraphs"))
        .toEqual(["one", "NEW", "two"])
})

test("linewise p pastes into a new list-item block", async () => {
    const driver = await getDriver()
    await openEditor(driver)
    await driver.findElement(By.id("source")).click()
    await sendF8(driver)
    await driver.executeScript(`
        const source = document.getElementById("source")
        source.value = "NEW"
        source.setSelectionRange(0, 0)
    `)
    await driver.actions().sendKeys("y").perform()
    await driver.actions().sendKeys("y").perform()
    await driver.findElement(By.id("rich")).click()
    await sendF8(driver)
    await driver.executeScript(`
        const text = document.querySelector("#rich li p").firstChild
        document.getSelection().setBaseAndExtent(text, 2, text, 2)
    `)
    await driver.actions().sendKeys("p").perform()
    expect(await waitForValue(driver, 'return [...document.querySelectorAll("#rich li p")].map(p => p.textContent)', ["item", "NEW"], "list item texts"))
        .toEqual(["item", "NEW"])
})

test("multiline linewise p pastes one list-item block per line", async () => {
    const driver = await getDriver()
    await openEditor(driver)
    await driver.findElement(By.id("source")).click()
    await sendF8(driver)
    await driver.executeScript(`
        const source = document.getElementById("source")
        source.value = "A\\nB"
        source.setSelectionRange(0, 0)
    `)
    await driver.actions().sendKeys("V").perform()
    await driver.actions().sendKeys("j").perform()
    await driver.actions().sendKeys("y").perform()
    await driver.findElement(By.id("rich")).click()
    await sendF8(driver)
    await driver.executeScript(`
        const text = document.querySelector("#rich li p").firstChild
        document.getSelection().setBaseAndExtent(text, 2, text, 2)
    `)
    await driver.actions().sendKeys("p").perform()
    expect(await waitForValue(driver, 'return [...document.querySelectorAll("#rich li p")].map(p => p.textContent)', ["item", "A", "B"], "list item texts"))
        .toEqual(["item", "A", "B"])
})

test("linewise P pastes into a new list-item block above", async () => {
    const driver = await getDriver()
    await openEditor(driver)
    await driver.findElement(By.id("source")).click()
    await sendF8(driver)
    await driver.executeScript(`
        const source = document.getElementById("source")
        source.value = "NEW"
        source.setSelectionRange(0, 0)
    `)
    await driver.actions().sendKeys("y").perform()
    await driver.actions().sendKeys("y").perform()
    await driver.findElement(By.id("rich")).click()
    await sendF8(driver)
    await driver.executeScript(`
        const text = document.querySelector("#rich li p").firstChild
        document.getSelection().setBaseAndExtent(text, 2, text, 2)
    `)
    await driver.actions().sendKeys("P").perform()
    expect(await waitForValue(driver, 'return [...document.querySelectorAll("#rich li p")].map(p => p.textContent)', ["NEW", "item"], "list item texts"))
        .toEqual(["NEW", "item"])
})

test("linewise P above the first list item pastes into the empty item the page opened", async () => {
    const driver = await getDriver()
    await openEditor(driver)
    await driver.findElement(By.id("source")).click()
    await sendF8(driver)
    await driver.executeScript(`
        const source = document.getElementById("source")
        source.value = "NEW"
        source.setSelectionRange(0, 0)
    `)
    await driver.actions().sendKeys("y").perform()
    await driver.actions().sendKeys("y").perform()
    await driver.findElement(By.id("pmRich")).click()
    await sendF8(driver)
    await driver.executeScript(`
        const text = document.querySelector("#pmRich li p").firstChild
        document.getSelection().setBaseAndExtent(text, 0, text, 0)
    `)
    await driver.actions().sendKeys("P").perform()
    expect(await waitForValue(driver, 'return window.enterCount', 1, "enter count")).toBe(1)
    expect(await waitForValue(driver, 'return [...document.querySelectorAll("#pmRich li")].map(li => li.textContent)', ["NEW", "rows", "hem"], "pm rich list items"))
        .toEqual(["NEW", "rows", "hem"])
})

test("o sends Shift+Enter to a soft-newline editor", async () => {
    const driver = await getDriver()
    await openEditor(driver, "soft")
    await driver.executeScript(`
        const text = document.querySelector("#rich strong").firstChild
        document.getSelection().setBaseAndExtent(text, 2, text, 2)
    `)
    await driver.actions().sendKeys("o").perform()
    await driver.actions().sendKeys("NEW").perform()
    expect(await waitForValue(driver, 'return window.softCount', 1, "soft enter count")).toBe(1)
    expect(await waitForValue(driver, 'return window.enterCount', 0, "enter count")).toBe(0)
    expect(await waitForValue(driver, 'return document.querySelector("#rich > p").textContent', "alphaNEW", "rich paragraph text"))
        .toBe("alphaNEW")
})

test("O keeps the current block and lands on the soft line above", async () => {
    const driver = await getDriver()
    await openEditor(driver, "soft")
    await driver.findElement(By.id("plainRich")).click()
    await sendF8(driver)
    await driver.executeScript(`
        const text = document.querySelectorAll("#plainRich p")[1].firstChild
        document.getSelection().setBaseAndExtent(text, 1, text, 1)
    `)
    await driver.actions().sendKeys("O").perform()
    await driver.actions().sendKeys("NEW").perform()
    expect(await waitForValue(driver, 'return window.softCount', 1, "soft enter count")).toBe(1)
    expect(await waitForValue(driver, 'return window.enterCount', 0, "enter count")).toBe(0)
    expect(await waitForValue(driver, 'return [...document.querySelectorAll("#plainRich > p")].map(p => p.innerHTML)', ["one", "NEW<br>two"], "plain rich paragraphs"))
        .toEqual(["one", "NEW<br>two"])
})

test("Enter on o's empty soft line splits the block without a blank line", async () => {
    const driver = await getDriver()
    await openEditor(driver, "soft")
    await driver.executeScript(`
        const text = document.querySelector("#rich strong").firstChild
        document.getSelection().setBaseAndExtent(text, 2, text, 2)
    `)
    await driver.actions().sendKeys("o").perform()
    await driver.actions().sendKeys(Key.ENTER).perform()
    await driver.wait(async () =>
        await driver.executeScript<number>('return window.enterCount') === 1,
        5000,
    )
    expect(await waitForValue(driver, 'return [...document.querySelectorAll("#rich > p")].map(p => p.textContent)', ["alpha", ""], "rich paragraphs"))
        .toEqual(["alpha", ""])
    expect(await waitForValue(driver, 'return document.querySelectorAll("#rich > p br").length', 0, "rich line breaks"))
        .toBe(0)
    expect(await waitForValue(driver, 'return window.softCount', 1, "soft enter count")).toBe(1)
})

test("Enter on O's leading soft line opens an empty block above", async () => {
    const driver = await getDriver()
    await openEditor(driver, "soft")
    await driver.findElement(By.id("plainRich")).click()
    await sendF8(driver)
    await driver.executeScript(`
        const text = document.querySelectorAll("#plainRich p")[1].firstChild
        document.getSelection().setBaseAndExtent(text, 0, text, 0)
    `)
    await driver.actions().sendKeys("O").perform()
    await driver.actions().sendKeys(Key.ENTER).perform()
    await driver.wait(async () =>
        await driver.executeScript<number>('return window.enterCount') === 1,
        5000,
    )
    expect(await waitForValue(driver, 'return [...document.querySelectorAll("#plainRich > p")].map(p => p.innerHTML)', ["one", "", "two"], "plain rich paragraphs"))
        .toEqual(["one", "", "two"])
    expect(await waitForValue(driver, 'return window.softCount', 1, "soft enter count")).toBe(1)
})

test("a site rule overrides the global open-line newline", async () => {
    const driver = await getDriver()
    await openEditor(driver, "soft", {
        sites: [{
            pattern: "127.0.0.1",
            enabled: true,
            openLineNewline: "paragraph",
        }],
    })
    await driver.findElement(By.id("plainRich")).click()
    await sendF8(driver)
    await driver.executeScript(`
        const text = document.querySelectorAll("#plainRich p")[1].firstChild
        document.getSelection().setBaseAndExtent(text, 1, text, 1)
    `)
    await driver.actions().sendKeys("O").perform()
    await driver.actions().sendKeys("NEW").perform()
    expect(await waitForValue(driver, 'return window.enterCount', 1, "enter count")).toBe(1)
    expect(await waitForValue(driver, 'return window.softCount', 0, "soft enter count")).toBe(0)
    expect(await waitForValue(driver, 'return [...document.querySelectorAll("#plainRich > p")].map(p => p.textContent)', ["one", "NEW", "two"], "plain rich paragraphs"))
        .toEqual(["one", "NEW", "two"])
})
