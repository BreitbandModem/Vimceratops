/** Shared fixtures for the local editor e2e suites: a small page server,
 * the common editor bindings, and navigation. Each suite keeps only its
 * markup and its own extra bindings/helpers. */
import { createServer, Server } from "http"
import { AddressInfo } from "net"
import { By, Key } from "selenium-webdriver"
import { Driver } from "selenium-webdriver/firefox"

/** A local HTTP server for editor pages, keyed by request path. The
 * root page is served for any path without its own markup. */
export class EditorPages {
    private server: Server

    constructor(private pages: Record<string, string>) {
        this.server = createServer((request, response) => {
            response.setHeader("Content-Type", "text/html; charset=utf-8")
            response.end(this.pages[request.url] ?? this.pages["/"])
        })
    }

    listen(): Promise<void> {
        return new Promise(resolve =>
            this.server.listen(0, "127.0.0.1", resolve),
        )
    }

    close(): Promise<void> {
        return new Promise((resolve, reject) =>
            this.server.close(error => (error ? reject(error) : resolve())),
        )
    }

    url(path = "/"): string {
        return `http://127.0.0.1:${(this.server.address() as AddressInfo).port}${path}`
    }
}

/** Bind the editor's input-mode maps and any extra top-level config. F8
 * enters input mode from insert in every suite. */
export async function setEditorConfig(
    driver: Driver,
    maps: Record<string, string> = {},
    config: Record<string, string> = {},
): Promise<void> {
    const mapCalls = Object.entries(maps).map(
        ([keys, command]) =>
            `await tri.config.set("inputmaps", ${JSON.stringify(keys)}, ${JSON.stringify(command)})`,
    )
    const configCalls = Object.entries(config).map(
        ([name, value]) =>
            `await tri.config.set(${JSON.stringify(name)}, ${JSON.stringify(value)})`,
    )
    await driver.executeScript(`
        return (async () => {
            await tri.config.set("imaps", "<F8>", "mode input")
            ${mapCalls.join("\n            ")}
            ${configCalls.join("\n            ")}
        })()
    `)
}

/** Open one of the server's pages and, when given an element id, focus
 * that editor and enter input mode. */
export async function openEditorPage(
    driver: Driver,
    url: string,
    id?: string,
): Promise<void> {
    await driver.get(url)
    if (id) await driver.findElement(By.id(id)).click()
    await driver.actions().sendKeys(Key.F8).perform()
}
