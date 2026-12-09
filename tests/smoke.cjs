/*
 * End-to-end smoke test for the extracted extension.
 *
 *   npm run build
 *   npx web-ext build --source-dir build --artifacts-dir artifacts --overwrite-dest
 *   node tests/smoke.cjs
 *   node tests/smoke.cjs --tridactyl
 *
 * It installs the built extension in a headless Firefox, serves the local
 * fixture, and drives the engine with real WebDriver keys. With --tridactyl
 * it also installs the newest Tridactyl zip in tridactyl/web-ext-artifacts
 * and applies the same :unbindurl coexistence setup as contrib/tridactylrc.
 */
const http = require("http")
const fs = require("fs")
const path = require("path")
const { Builder, By, Key } = require("selenium-webdriver")
const firefox = require("selenium-webdriver/firefox")

const ROOT = path.resolve(__dirname, "..")
const ARTIFACTS = path.join(ROOT, "artifacts")
const FIXTURE = path.join(__dirname, "fixture.html")
const TRIDACTYL_DIR = "/home/matthias/git/tridactyl/web-ext-artifacts"
const WITH_TRIDACTYL = process.argv.includes("--tridactyl")

function newestZip(directory) {
  if (!fs.existsSync(directory)) return null
  return fs
    .readdirSync(directory)
    .filter((name) => /\.zip$/i.test(name) && !/source/i.test(name))
    .map((name) => {
      const file = path.join(directory, name)
      return { file, mtime: fs.statSync(file).mtimeMs }
    })
    .sort((a, b) => b.mtime - a.mtime)[0]?.file
}

const EXTENSION = newestZip(ARTIFACTS)
const TRIDACTYL = newestZip(TRIDACTYL_DIR)
if (!EXTENSION) {
  console.error("No built zip in artifacts/. Run build and web-ext build first.")
  process.exit(2)
}
if (WITH_TRIDACTYL && !TRIDACTYL) {
  console.error("No Tridactyl zip in", TRIDACTYL_DIR)
  process.exit(2)
}

let failures = 0
const results = []

async function check(name, fn) {
  try {
    const detail = await fn()
    results.push({ name, ok: true, detail })
    console.log("PASS", name, detail ? `— ${detail}` : "")
  } catch (error) {
    failures++
    results.push({ name, ok: false, detail: error.message })
    console.log("FAIL", name, "—", error.message)
  }
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

async function main() {
  const html = fs.readFileSync(FIXTURE)
  const server = http.createServer((request, response) => {
    response.setHeader("Content-Type", "text/html; charset=utf-8")
    response.end(html)
  })
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve))
  const url = `http://127.0.0.1:${server.address().port}/`
  console.log("extension:", EXTENSION)
  console.log("fixture:  ", url)
  console.log("tridactyl:", WITH_TRIDACTYL ? TRIDACTYL : "not installed")

  const options = new firefox.Options()
  if (!process.env.HEADED) options.addArguments("-headless")
  const service = new firefox.ServiceBuilder().addArguments(
    "--allow-system-access",
  )
  const driver = await new Builder()
    .forBrowser("firefox")
    .setFirefoxOptions(options)
    .setFirefoxService(service)
    .build()

  const exec = (script, ...args) => driver.executeScript(script, ...args)
  const extensionUuid = async (addonId) => {
    await driver.get("about:debugging#/runtime/this-firefox")
    await sleep(800)
    return exec(
      `
      const lines = document.body.innerText.split("\\n").map(l => l.trim())
      for (let i = 0; i < lines.length; i++) {
        if (lines[i] === "Extension ID" && lines[i + 1] === arguments[0]) {
          for (let j = i; j < Math.min(lines.length, i + 8); j++)
            if (lines[j] === "Internal UUID") return lines[j + 1]
        }
      }
      return null
    `,
      addonId,
    )
  }
  const configureHintRules = async (addonId) => {
    const uuid = await extensionUuid(addonId)
    if (!uuid) throw new Error("Vimceratops internal UUID not found")
    await driver.get(`moz-extension://${uuid}/options.html`)
    await driver.wait(
      () => exec('return Boolean(document.getElementById("hintRules"))'),
      15000,
      "the hint rules field did not appear",
    )
    await exec(
      `
      const el = document.getElementById("hintRules")
      el.value = arguments[0]
      el.dispatchEvent(new Event("input", { bubbles: true }))
      return el.value
    `,
      JSON.stringify([
        { pattern: "127.0.0.1", selector: ".slack-format-button" },
      ]),
    )
    const save = await driver.findElement(By.id("save"))
    if (!(await save.isEnabled()))
      throw new Error("the hint rules edit did not mark the form dirty")
    await save.click()
    await driver.wait(
      async () =>
        (await exec('return document.getElementById("status").textContent')) ===
        "Saved.",
      8000,
      "the hint rules were not saved",
    )
  }
  const mode = () =>
    exec(
      'return document.getElementById("vimceratops-mode")?.dataset.mode ?? null',
    )
  const badgeText = () =>
    exec(
      'return document.getElementById("vimceratops-mode")?.textContent ?? ""',
    )
  const badgeVisible = () =>
    exec(
      'const el = document.getElementById("vimceratops-mode"); return !!el && el.style.display !== "none"',
    )
  const fieldMode = () =>
    exec(
      "return document.documentElement.dataset.vimceratopsFieldMode ?? null",
    )
  const waitMode = (expected, timeout = 5000) =>
    driver.wait(
      async () => (await mode()) === expected,
      timeout,
      `mode did not become ${expected}`,
    )
  const text = (selector) =>
    exec(`
      const el = document.querySelector(${JSON.stringify(selector)})
      return el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement
        ? el.value
        : el.textContent
    `)
  const waitText = (id, predicate, message) =>
    driver.wait(async () => predicate(await text(id)), 5000, message)
  const send = async (...keys) => {
    await driver.actions().sendKeys(...keys).perform()
  }
  const sendPaused = async (keys, pause = 120) => {
    const actions = driver.actions()
    keys.forEach((key, index) => {
      if (index) actions.pause(pause)
      actions.sendKeys(key)
    })
    await actions.perform()
  }
  const click = async (selector) =>
    driver.findElement(By.css(selector)).click()
  const setRichCaret = (paragraph, offset) =>
    exec(`
      const p = document.querySelector(${JSON.stringify(paragraph)})
      const host = p.closest('[contenteditable]')
      host.focus()
      const node = p.firstChild
      const range = document.createRange()
      range.setStart(node, Math.min(${offset}, node.nodeValue.length))
      range.collapse(true)
      const selection = getSelection()
      selection.removeAllRanges()
      selection.addRange(range)
      return true
    `)
  const richCaret = () =>
    exec(`
      const selection = getSelection()
      const node = selection.focusNode
      const element = node && node.nodeType === 1 ? node : node?.parentElement
      const paragraph = element?.closest?.('#rich p')
      return {
        paragraph: paragraph?.id ?? null,
        offset: selection.focusOffset,
        text: paragraph?.textContent ?? null,
      }
    `)
  const setTextareaCaret = (selector, start, end = start) =>
    exec(`
      const el = document.querySelector(${JSON.stringify(selector)})
      el.focus()
      el.setSelectionRange(${start}, ${end})
      return true
    `)
  const selectionOf = (selector) =>
    exec(`
      const el = document.querySelector(${JSON.stringify(selector)})
      return { start: el.selectionStart, end: el.selectionEnd, value: el.value }
    `)
  const blockIds = () =>
    exec(
      "return [...document.querySelectorAll('[data-block-id]')].map(b => b.dataset.blockId)",
    )
  const setNotionCaret = (blockId, offset) =>
    exec(`
      const block = document.querySelector('[data-block-id="' + ${JSON.stringify(blockId)} + '"]')
      const leaf = block.querySelector('[data-content-editable-leaf]')
      leaf.focus()
      const node = leaf.firstChild
      const range = document.createRange()
      range.setStart(node, Math.min(${offset}, node.nodeValue.length))
      range.collapse(true)
      const selection = getSelection()
      selection.removeAllRanges()
      selection.addRange(range)
      return true
    `)
  const notionCaret = () =>
    exec(`
      const selection = getSelection()
      const node = selection.focusNode
      const element = node && node.nodeType === 1 ? node : node?.parentElement
      const leaf = element?.closest?.('[data-content-editable-leaf]')
      const block = element?.closest?.('[data-block-id]')
      return {
        block: block?.dataset.blockId ?? null,
        offset: selection.focusOffset,
        text: leaf?.textContent ?? null,
      }
    `)
  const fixtureLog = () =>
    exec('return document.getElementById("log")?.textContent ?? ""')
  const activeInfo = () =>
    exec(`
      const el = document.activeElement
      return {
        tag: el?.tagName ?? null,
        id: el?.id ?? null,
        inRich: !!el?.closest?.('#rich'),
        body: el === document.body || el === document.documentElement,
      }
    `)

  try {
    if (WITH_TRIDACTYL) {
      await driver.installAddon(TRIDACTYL, true)
      let extensionHandle = null
      await driver.wait(async () => {
        const handles = await driver.getAllWindowHandles()
        for (const handle of handles) {
          await driver.switchTo().window(handle)
          try {
            const current = await driver.getCurrentUrl()
            if (current.startsWith("moz-extension://")) {
              extensionHandle = handle
              return true
            }
          } catch (_) {}
        }
        return false
      }, 30000, "Tridactyl extension tab did not appear")
      await driver.switchTo().window(extensionHandle)
      await driver.wait(
        () => exec("return Boolean(window.tri && window.tri.excmds)"),
        60000,
        "window.tri did not appear",
      )
      await exec(`
        return (async () => {
          const cmds = window.tri.excmds;
          for (const [mode, key] of [
            ["--mode=insert", "<Escape>"],
            ["--mode=insert", "<C-[>"],
            ["--mode=input", "<Escape>"],
            ["--mode=input", "<C-[>"],
          ]) await cmds.unbindurl("127.0.0.1", mode, key);
          await cmds.bind(
            "--mode=externalvisual",
            "f",
            "hint",
            "-J",
            "-c",
            ".slack-format-button",
          );
          return true;
        })()
      `)
      console.log(
        "Tridactyl: unbound insert/input Escape for 127.0.0.1 and bound externalvisual f",
      )
    }

    const vimceratopsId = await driver.installAddon(EXTENSION, true)
    if (WITH_TRIDACTYL) await configureHintRules(vimceratopsId)

    await driver.get(url)
    await driver.wait(
      () =>
        exec(
          'return Boolean(document.getElementById("vimceratops-mode"))',
        ),
      8000,
      "vimceratops badge did not appear",
    )

    await check("insert mode types normally", async () => {
      await click("#r1")
      await waitMode("insert")
      if ((await fieldMode()) !== "insert")
        throw new Error(`field-mode attribute is ${JSON.stringify(await fieldMode())}`)
      await send("ZZ")
      await waitText("#rich", (value) => value.includes("ZZ"), "typing did not reach the editor")
      return `"${await badgeText()}"`
    })

    await check("Escape enters normal", async () => {
      await driver.get(url)
      await click("#r1")
      await waitMode("insert")
      await send(Key.ESCAPE)
      await waitMode("normal")
      if ((await fieldMode()) !== "normal")
        throw new Error(`field-mode attribute is ${JSON.stringify(await fieldMode())}`)
      return await badgeText()
    })

    await check("D deletes to the logical line end", async () => {
      await dragCaret("#r1", 6)
      await send("D")
      await waitText(
        "#r1",
        (value) => value.trimEnd() === "alpha",
        `r1 is ${JSON.stringify(await text("#r1"))}`,
      )
      return JSON.stringify(await text("#r1"))
    })

    await check("u undoes the D edit", async () => {
      await send("u")
      await waitText(
        "#r1",
        (value) => value.trimEnd() === "alpha beta gamma",
        "undo did not restore the line",
      )
      return JSON.stringify(await text("#r1"))
    })

    await check("x deletes the character under the caret", async () => {
      await driver.get(url)
      await click("#r1")
      await waitMode("insert")
      await send(Key.ESCAPE)
      await waitMode("normal")
      await dragCaret("#r1", 0)
      await send("x")
      await waitText(
        "#r1",
        (value) => value.startsWith("lpha"),
        `r1 is ${JSON.stringify(await text("#r1"))}`,
      )
      return JSON.stringify(await text("#r1"))
    })

    await check("j and k cross logical lines", async () => {
      await driver.get(url)
      await click("#r1")
      await waitMode("insert")
      await send(Key.ESCAPE)
      await waitMode("normal")
      await dragCaret("#r1", 6)
      await send("j")
      await driver.wait(
        async () => (await richCaret()).paragraph === "r2",
        5000,
        "j did not land in r2",
      )
      const down = await richCaret()
      await send("k")
      await driver.wait(
        async () => (await richCaret()).paragraph === "r1",
        5000,
        "k did not return to r1",
      )
      return `r2 offset ${down.offset}`
    })

    await check("visual d deletes a selection", async () => {
      await driver.get(url)
      await click("#r1")
      await waitMode("insert")
      await send(Key.ESCAPE)
      await waitMode("normal")
      await dragCaret("#r1", 0)
      const before = await text("#r1")
      await send("v")
      await waitMode("visual")
      await sendPaused(["l", "l"])
      await send("d")
      await waitMode("normal")
      await driver.wait(
        async () => (await text("#r1")).length < before.length,
        5000,
        "visual d did not shorten r1",
      )
      return `${JSON.stringify(before)} -> ${JSON.stringify(await text("#r1"))}`
    })

    await check("o opens a line and enters insert", async () => {
      await driver.get(url)
      await click("#r1")
      await waitMode("insert")
      await send(Key.ESCAPE)
      await waitMode("normal")
      await dragCaret("#r1", 5)
      await send("o")
      await waitMode("insert")
      await send("NEW")
      await waitText("#rich", (value) => value.includes("NEW"), "typing after o failed")
      return await badgeText()
    })

    await check("textarea x and j", async () => {
      await driver.get(url)
      await click("#area")
      await waitMode("insert")
      await send(Key.ESCAPE)
      await waitMode("normal")
      await setTextareaCaret("#area", 0)
      await send("x")
      await driver.wait(
        async () =>
          (await selectionOf("#area")).value.startsWith("ne two three"),
        5000,
        "textarea x failed",
      )
      await setTextareaCaret("#area", 0)
      await send("j")
      const after = await selectionOf("#area")
      if (after.start < 13)
        throw new Error("textarea j did not leave the first line")
      return `caret ${after.start}`
    })

    await check("textarea dd removes a line", async () => {
      await driver.get(url)
      await click("#area")
      await waitMode("insert")
      await send(Key.ESCAPE)
      await waitMode("normal")
      await setTextareaCaret("#area", 0)
      await sendPaused(["d", "d"])
      await driver.wait(
        async () =>
          !(await selectionOf("#area")).value.includes("one two three"),
        5000,
        "dd did not remove the first line",
      )
      return JSON.stringify((await selectionOf("#area")).value)
    })

    await check("input x deletes a character", async () => {
      await driver.get(url)
      await click("#input")
      await waitMode("insert")
      await send(Key.ESCAPE)
      await waitMode("normal")
      await setTextareaCaret("#input", 0)
      await send("x")
      await driver.wait(
        async () => (await selectionOf("#input")).value === "ello world",
        5000,
        "input x failed",
      )
      return "ello world"
    })

    await check("password fields stay outside the layer", async () => {
      await driver.get(url)
      await click("#password")
      await sleep(250)
      if (await badgeVisible())
        throw new Error("badge visible on a password field")
      if ((await fieldMode()) !== null)
        throw new Error(
          `field-mode attribute set on a password field: ${JSON.stringify(await fieldMode())}`,
        )
      await exec('document.getElementById("password").value = ""')
      await send("x")
      const value = await exec(
        'return document.getElementById("password").value',
      )
      if (value !== "x")
        throw new Error(`typing was swallowed: ${JSON.stringify(value)}`)
      return "badge hidden; normal typing"
    })

    await check("Notion-like j crosses blocks by synthetic ArrowDown", async () => {
      await driver.get(url)
      await setNotionCaret("b1", 5)
      await waitMode("insert")
      await send(Key.ESCAPE)
      await waitMode("normal")
      await send("j")
      await driver.wait(
        async () => (await notionCaret()).block === "b2",
        5000,
        "j did not cross to b2",
      )
      const caret = await notionCaret()
      if (caret.offset !== 5)
        throw new Error(`column not preserved: offset ${caret.offset}`)
      await driver.wait(
        async () => (await fixtureLog()).includes("ArrowDown -> block b2"),
        3000,
        "fixture did not accept the synthetic ArrowDown",
      )
      return `b2 offset ${caret.offset}`
    })

    await check("Notion-like G, gg and } use the unit walk", async () => {
      await send("G")
      await driver.wait(
        async () => (await notionCaret()).block === "b3",
        5000,
        "G did not reach b3",
      )
      const end = await notionCaret()
      await sendPaused(["g", "g"])
      await driver.wait(
        async () => (await notionCaret()).block === "b1",
        5000,
        "gg did not reach b1",
      )
      await send("}")
      await driver.wait(
        async () => (await notionCaret()).block === "b2",
        5000,
        "} did not reach b2",
      )
      return `G b3 offset ${end.offset}, gg b1, } b2`
    })

    await check("Notion-like dd removes a block", async () => {
      await driver.get(url)
      await setNotionCaret("b2", 0)
      await waitMode("insert")
      await send(Key.ESCAPE)
      await waitMode("normal")
      await sendPaused(["d", "d"])
      await driver.wait(
        async () => (await blockIds()).length === 2,
        5000,
        "dd did not remove a block",
      )
      return (await blockIds()).join(",")
    })

    await check("second Escape releases to the host", async () => {
      await driver.get(url)
      await click("#r1")
      await waitMode("insert")
      await send(Key.ESCAPE)
      await waitMode("normal")
      const before = await text("#rich")
      await send(Key.ESCAPE)
      await sleep(250)
      const active = await activeInfo()
      if (!active.body) throw new Error(`focus stayed on ${JSON.stringify(active)}`)
      await send("j")
      await sleep(100)
      if ((await text("#rich")) !== before)
        throw new Error("released j still edited the editor")
      if (await badgeVisible())
        throw new Error("badge still visible after release")
      if ((await fieldMode()) !== null)
        throw new Error(
          `field-mode attribute survived release: ${JSON.stringify(await fieldMode())}`,
        )
      await click("#r1")
      await waitMode("insert")
      return "focus left, j was passive, click re-entered insert"
    })

    if (WITH_TRIDACTYL) {
      const enterVisualSelection = async () => {
        await driver.get(url)
        await click("#area")
        await waitMode("insert")
        await setTextareaCaret("#area", 2, 8)
        await send(Key.ESCAPE)
        await waitMode("normal")
        await send("v")
        await waitMode("visual")
      }
      const enterVisualLineSelection = async () => {
        await driver.get(url)
        await click("#area")
        await waitMode("insert")
        await setTextareaCaret("#area", 2, 8)
        await send(Key.ESCAPE)
        await waitMode("normal")
        await send("V")
        await waitMode("visualline")
      }
      const hintLabels = async () => {
        await driver.wait(
          () =>
            exec(
              'return document.querySelectorAll(".TridactylHint").length > 0',
            ),
          8000,
          "Tridactyl hints did not appear",
        )
        return exec(
          'return [...document.querySelectorAll(".TridactylHint")].map(el => el.textContent)',
        )
      }
      const hintsGone = () =>
        exec('return document.querySelectorAll(".TridactylHint").length === 0')
      const selectionRestored = async (start, end) => {
        const selection = await selectionOf("#area")
        if (selection.start !== start || selection.end !== end)
          throw new Error(
            `selection is ${selection.start}..${selection.end}, expected ${start}..${end}`,
          )
        await waitMode("visual")
        const active = await activeInfo()
        if (active.id !== "area")
          throw new Error(`focus did not return to #area: ${JSON.stringify(active)}`)
      }

      await check("external visual f hints only the formatting buttons", async () => {
        await enterVisualSelection()
        await exec(
          "delete document.body.dataset.formatClicked; delete document.body.dataset.otherClicked; return true",
        )
        // Tridactyl hints only in-viewport elements; the fixture puts the
        // toolbar below the textarea so both buttons need to be visible.
        await exec(
          'document.querySelector("#slack-toolbar").scrollIntoView({ block: "center" }); return true',
        )
        await sleep(200)
        await send("f")
        const labels = await hintLabels()
        if (labels.length !== 2)
          throw new Error(
            `expected 2 formatting hints, got ${labels.length}: ${JSON.stringify(labels)}`,
          )
        if (labels.some((label) => !label))
          throw new Error(`missing hint label: ${JSON.stringify(labels)}`)
        await sendPaused([...labels[0]], 80)
        await driver.wait(
          () => exec("return document.body.dataset.formatClicked != null"),
          5000,
          "the formatting hint did not click its button",
        )
        await driver.wait(hintsGone, 5000, "hints did not close")
        const format = await exec(
          "return document.body.dataset.formatClicked ?? null",
        )
        if (!["bold", "italic"].includes(format))
          throw new Error(`wrong formatting button clicked: ${format}`)
        if (await exec("return document.body.dataset.otherClicked ?? null"))
          throw new Error("the non-formatting button was clicked")
        await selectionRestored(2, 8)
        return `hint ${labels[0]} clicked ${format}`
      })

      await check("Escape cancels an external hint and restores visual", async () => {
        await enterVisualSelection()
        await exec(
          "delete document.body.dataset.formatClicked; delete document.body.dataset.otherClicked; return true",
        )
        await exec(
          'document.querySelector("#slack-toolbar").scrollIntoView({ block: "center" }); return true',
        )
        await sleep(200)
        await send("f")
        const labels = await hintLabels()
        if (labels.length !== 2)
          throw new Error(
            `expected 2 formatting hints, got ${labels.length}: ${JSON.stringify(labels)}`,
          )
        await send(Key.ESCAPE)
        await driver.wait(hintsGone, 5000, "hints did not close on Escape")
        await sleep(100)
        await selectionRestored(2, 8)
        if (await exec("return document.body.dataset.formatClicked ?? null"))
          throw new Error("cancel clicked the hint target")
        return `hint ${labels.join(",")} cancelled`
      })

      await check("hintRules narrow the default visual-line hint", async () => {
        await enterVisualLineSelection()
        await exec(
          "delete document.body.dataset.formatClicked; delete document.body.dataset.otherClicked; return true",
        )
        await exec(
          'document.querySelector("#slack-toolbar").scrollIntoView({ block: "center" }); return true',
        )
        await sleep(200)
        const before = await selectionOf("#area")
        await send("f")
        const labels = await hintLabels()
        if (labels.length !== 2)
          throw new Error(
            `expected 2 hintRules targets, got ${labels.length}: ${JSON.stringify(labels)}`,
          )
        await sendPaused([...labels[0]], 80)
        await driver.wait(
          () => exec("return document.body.dataset.formatClicked != null"),
          5000,
          "the hintRules hint did not click its button",
        )
        await driver.wait(hintsGone, 5000, "hints did not close")
        const after = await selectionOf("#area")
        if (after.start !== before.start || after.end !== before.end)
          throw new Error(
            `selection is ${after.start}..${after.end}, expected ${before.start}..${before.end}`,
          )
        await waitMode("visualline")
        const active = await activeInfo()
        if (active.id !== "area")
          throw new Error(
            `focus did not return to #area: ${JSON.stringify(active)}`,
          )
        if (await exec("return document.body.dataset.otherClicked ?? null"))
          throw new Error("the non-formatting button was clicked")
        return `hintRules hinted ${labels.join(",")} in visual-line`
      })

      await check("normal-mode f still finds a character", async () => {
        await driver.get(url)
        await click("#area")
        await waitMode("insert")
        await send(Key.ESCAPE)
        await waitMode("normal")
        await setTextareaCaret("#area", 0)
        await sendPaused(["f", "t"])
        await driver.wait(
          async () => (await selectionOf("#area")).start === 4,
          5000,
          "normal-mode f did not find the first t",
        )
        return "f t moved the caret to 4"
      })
    }
  } finally {
    try {
      console.log("\nfixture log:\n" + (await fixtureLog()))
    } catch (_) {}
    await driver.quit()
    await new Promise((resolve) => server.close(resolve))
  }

  console.log("\nsummary")
  for (const result of results) console.log(result.ok ? "  ok  " : "  FAIL", result.name)
  process.exit(failures ? 1 : 0)

  // Set the rich caret while already in normal mode. The first click/escape
  // in each test has already focused the editor.
  async function dragCaret(paragraph, offset) {
    await setRichCaret(paragraph, offset)
  }
}

main().catch((error) => {
  console.error(error)
  process.exit(2)
})
