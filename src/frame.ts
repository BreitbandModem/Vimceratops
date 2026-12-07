/** Frame role flags shared by the badge, commandline and boot code.
 *
 * The options page embeds the real content script in `playground.html` as an
 * iframe. That frame is a real child of the options page, but for the editor
 * it should behave like a top-level page: its badge and commandline must be
 * local, not posted to the parent. The query flag marks it.
 */

const EXTENSION_SCHEME = /^(?:moz|chrome)-extension:$/

export const IS_PLAYGROUND =
    EXTENSION_SCHEME.test(location.protocol) &&
    location.pathname.endsWith("/playground.html") &&
    new URLSearchParams(location.search).has("playground")

/** The options page loads the content script itself so its CSS and keymap
 * textareas get the real Vim layer. The marker on <html> keeps that mode
 * scoped to the options page. */
export const IS_OPTIONS =
    EXTENSION_SCHEME.test(location.protocol) &&
    location.pathname.endsWith("/options.html") &&
    (document.documentElement?.hasAttribute("data-vimceratops-options") ??
        false)

/** Pages that embed the editor outside a normal site. Both are always on. */
export const IS_EMBEDDED = IS_PLAYGROUND || IS_OPTIONS

export const IS_TOP = window.top === window || IS_PLAYGROUND
