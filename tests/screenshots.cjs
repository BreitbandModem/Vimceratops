/*
 * Generate the AMO listing screenshots from the built extension.
 *
 *   npm run amo:screenshots
 *   HEADED=1 npm run amo:screenshots
 *
 * The script installs the newest zip in artifacts/ into a clean Firefox
 * profile, serves amo/screenshot.html, and captures a normal-mode editor and
 * the in-page / search prompt at 1280x800.
 */
const http = require("http")
const fs = require("fs")
const path = require("path")
const { Builder, By, Key } = require("selenium-webdriver")
const firefox = require("selenium-webdriver/firefox")

const ROOT = path.resolve(__dirname, "..")
const ARTIFACTS = path.join(ROOT, "artifacts")
const AMO = path.join(ROOT, "amo")
const FIXTURE = path.join(AMO, "screenshot.html")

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
if (!EXTENSION) {
  console.error("No built zip in artifacts/. Run `npm run package:release` first.")
  process.exit(2)
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

async function main() {
  const html = fs.readFileSync(FIXTURE)
  const icon = fs.readFileSync(
    path.join(ROOT, "extension/icons/vimceratops-128.png"),
  )
  const server = http.createServer((request, response) => {
    if (request.url === "/vimceratops-128.png") {
      response.setHeader("Content-Type", "image/png")
      response.end(icon)
      return
    }
    response.setHeader("Content-Type", "text/html; charset=utf-8")
    response.end(html)
  })
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve))
  const url = `http://127.0.0.1:${server.address().port}/`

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

  const exec = (script) => driver.executeScript(script)
  const mode = () =>
    exec(
      'return document.getElementById("vimceratops-mode")?.dataset.mode ?? null',
    )
  const waitMode = (expected, timeout = 8000) =>
    driver.wait(
      async () => (await mode()) === expected,
      timeout,
      `mode did not become ${expected}`,
    )
  const commandlineVisible = () =>
    exec(`
      const el = document.getElementById("vimceratops-commandline")
      return !!el && el.style.display !== "none"
    `)
  const save = async (name) => {
    const png = await driver.takeScreenshot()
    const file = path.join(AMO, name)
    fs.writeFileSync(file, png, "base64")
    console.log("wrote", path.relative(ROOT, file))
  }

  try {
    console.log("extension:", EXTENSION)
    console.log("fixture:  ", url)
    await driver.installAddon(EXTENSION, true)
    await driver.manage().window().setRect({ width: 1280, height: 800 })
    const viewport = await exec(
      "return { width: innerWidth, height: innerHeight }",
    )
    if (viewport.width !== 1280 || viewport.height !== 800) {
      await driver.manage().window().setRect({
        width: 1280 + (1280 - viewport.width),
        height: 800 + (800 - viewport.height),
      })
      console.log(
        "viewport:",
        await exec("return `${innerWidth}x${innerHeight}`"),
      )
    }
    await driver.get(url)
    await driver.wait(
      () =>
        exec(
          'return Boolean(document.getElementById("vimceratops-mode"))',
        ),
      8000,
      "vimceratops badge did not appear",
    )

    await driver.findElement(By.css("#editor")).click()
    await waitMode("insert")
    await driver.actions().sendKeys(Key.ESCAPE).perform()
    await waitMode("normal")
    await exec(`
      const el = document.getElementById("editor")
      el.focus()
      el.setSelectionRange(0, 0)
      return true
    `)
    await sleep(350)
    await save("screenshot-1.png")

    await driver.actions().sendKeys("/").perform()
    await driver.wait(commandlineVisible, 5000, "commandline did not open")
    await driver.actions().sendKeys("beta").perform()
    await sleep(250)
    await save("screenshot-2.png")
  } finally {
    await driver.quit()
    server.close()
  }
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
