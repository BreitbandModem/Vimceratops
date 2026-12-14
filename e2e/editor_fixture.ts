/** Shared fixtures for the local editor e2e suites: a small page server,
 * the common editor bindings, and navigation. Each suite keeps only its
 * markup and its own extra bindings/helpers. */
import { createServer, Server, ServerResponse } from "http"
import { readFile } from "fs/promises"
import { AddressInfo } from "net"
import { extname, resolve, sep } from "path"
import { By } from "selenium-webdriver"
import { Driver } from "selenium-webdriver/firefox"
import { sendF8 } from "./utils"

const CONTENT_TYPES: Record<string, string> = {
    ".css": "text/css",
    ".html": "text/html; charset=utf-8",
    ".js": "text/javascript; charset=utf-8",
    ".json": "application/json",
    ".map": "application/json",
    ".mjs": "text/javascript; charset=utf-8",
    ".png": "image/png",
    ".svg": "image/svg+xml",
    ".ttf": "font/ttf",
    ".woff": "font/woff",
    ".woff2": "font/woff2",
}

/** A local HTTP server for editor pages, keyed by request path. The
 * root page is served for any path without its own markup. The optional
 * assets map serves files for URL prefixes, for editors that need skins or
 * workers; anything else falls back to the root page. */
export class EditorPages {
    private server: Server

    constructor(
        private pages: Record<string, string>,
        private assets: Record<string, string> = {},
        /** Response headers per page path. A strict CSP page proves the model
         * bridges do not depend on page-realm eval. */
        private headers: Record<string, Record<string, string>> = {},
    ) {
        this.server = createServer((request, response) => {
            void this.respond(request.url ?? "/", response)
        })
    }

    private async respond(
        url: string,
        response: ServerResponse,
    ): Promise<void> {
        const page = this.pages[url]
        if (page !== undefined) {
            response.setHeader("Content-Type", "text/html; charset=utf-8")
            for (const [name, value] of Object.entries(this.headers[url] ?? {}))
                response.setHeader(name, value)
            response.end(page)
            return
        }
        const prefix = Object.keys(this.assets).find(candidate =>
            url.startsWith(candidate))
        if (prefix) {
            const root = resolve(this.assets[prefix])
            const file = resolve(root, url.slice(prefix.length).split("?")[0])
            if (file !== root && !file.startsWith(root + sep)) {
                response.statusCode = 403
                response.end("Forbidden")
                return
            }
            try {
                const data = await readFile(file)
                response.setHeader(
                    "Content-Type",
                    CONTENT_TYPES[extname(file)] ?? "application/octet-stream",
                )
                response.end(data)
            } catch (_) {
                response.statusCode = 404
                response.end("Not found")
            }
            return
        }
        response.setHeader("Content-Type", "text/html; charset=utf-8")
        response.end(this.pages["/"])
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
    await sendF8(driver)
}
