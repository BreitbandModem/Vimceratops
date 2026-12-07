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

export const IS_TOP = window.top === window || IS_PLAYGROUND
