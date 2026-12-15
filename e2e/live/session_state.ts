/** Saved login state for the live probe.
 *
 * A Selenium Firefox session uses a temporary profile, so cookies disappear
 * when it closes. The live runner saves the site's cookies and localStorage
 * after login and restores them into the next run's fresh browser, avoiding a
 * manual login every time. The file is plaintext and lives under the ignored
 * `artifacts-live/sessions/` directory; use `--fresh` to ignore it. */
import {
    chmodSync,
    existsSync,
    mkdirSync,
    readFileSync,
    writeFileSync,
} from "fs"
import { dirname, join } from "path"

export interface SavedCookie {
    name: string
    value: string
    path?: string
    domain?: string
    secure?: boolean
    httpOnly?: boolean
    expiry?: number
    sameSite?: string
}

export interface SavedSession {
    site: string
    url: string
    savedAt: string
    cookies: SavedCookie[]
    localStorage: Record<string, string>
}

export function sessionFile(siteId: string): string {
    return join(process.cwd(), "artifacts-live", "sessions", `${siteId}.json`)
}

export function loadSavedSession(siteId: string): SavedSession | null {
    const file = sessionFile(siteId)
    if (!existsSync(file)) return null
    try {
        const value = JSON.parse(readFileSync(file, "utf8"))
        if (!value || typeof value.url !== "string") return null
        return {
            site: siteId,
            url: value.url,
            savedAt: typeof value.savedAt === "string" ? value.savedAt : "",
            cookies: Array.isArray(value.cookies) ? value.cookies : [],
            localStorage: value.localStorage &&
                    typeof value.localStorage === "object"
                ? value.localStorage
                : {},
        }
    } catch (_) {
        return null
    }
}

export function writeSavedSession(
    siteId: string,
    session: Omit<SavedSession, "site">,
): string {
    const file = sessionFile(siteId)
    mkdirSync(dirname(file), { recursive: true })
    writeFileSync(
        file,
        JSON.stringify({ site: siteId, ...session }, null, 2),
        { mode: 0o600 },
    )
    try {
        chmodSync(file, 0o600)
    } catch (_) {
        // Best effort on filesystems without POSIX modes.
    }
    return file
}
