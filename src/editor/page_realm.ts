/** The page's own object behind a content-script DOM wrapper.
 *
 * Firefox hides page expandos behind Xray vision, but every DOM object in a
 * content script exposes `wrappedJSObject`: the page's object itself, with its
 * expandos and methods reachable. Editor adapters use this instead of
 * `window.eval`, because Firefox applies the page's Content Security Policy
 * to `eval` from a content script: a strict page (the AWS console, GitHub)
 * throws, and a model bridge built on `eval` silently declines every command.
 *
 * Same-realm doubles (jsdom unit tests, non-Firefox harnesses) have no
 * `wrappedJSObject`, so the value itself is returned. */
export function pageObject<T>(value: T): any {
    return (value as any)?.wrappedJSObject ?? value
}

/** A fresh record owned by the page's realm.
 *
 * Handing a content-script object to page code does not work: page code
 * cannot read its properties, so an editor API would see an empty spec. Every
 * object passed back into an editor API is therefore created with the page's
 * own constructor and filled from the content side. */
export function pageRecord(window: Window & typeof globalThis): any {
    const ctor = pageObject(window)?.Object
    if (typeof ctor !== "function") return {}
    try {
        return new ctor()
    } catch (_) {
        return {}
    }
}
