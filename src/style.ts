/** Inject the extension's built-in ring and the user's custom stylesheet.
 *
 * Both are applied through style elements owned by the extension. They are
 * not parsed as HTML, so a pasted `</style>` cannot close the element. The
 * caller decides whether the site policy allows the styles.
 */

export const CUSTOM_CSS_STYLE_ID = "vimceratops-user-style"
export const RING_STYLE_ID = "vimceratops-ring-style"

const FOCUSABLE = [
    "textarea",
    'input:not([type="checkbox"], [type="radio"], [type="range"], ' +
        '[type="color"], [type="file"], [type="button"], ' +
        '[type="submit"], [type="reset"])',
    '[contenteditable]:not([contenteditable="false"])',
].join(", ")

/** The built-in focus ring. The mode colour variable is published on <html>
 * whenever the field-mode attribute is active. Pending operator/char states
 * use a dashed line so "waiting for the next key" is visible. */
const RING_CSS = `
html[data-vimceratops-field-mode] :is(${FOCUSABLE}):focus {
    outline: 2px solid var(--vimceratops-mode-colour, #1e66f5) !important;
    outline-offset: 1px !important;
}

html[data-vimceratops-field-mode="operator"] :is(${FOCUSABLE}):focus,
html[data-vimceratops-field-mode="char"] :is(${FOCUSABLE}):focus {
    outline-style: dashed !important;
}
`

function styleRoot(): HTMLElement | null {
    return document.head ?? document.documentElement
}

/** Create or remove the built-in ring stylesheet. The user stylesheet is
 * moved after it so custom rules win when both set the same property. */
export function applyRingStyles(enabled: boolean): void {
    const existing = document.getElementById(
        RING_STYLE_ID,
    ) as HTMLStyleElement | null
    if (!enabled) {
        existing?.remove()
        return
    }
    const root = styleRoot()
    if (!root) return
    let style = existing
    if (!style || !style.isConnected) {
        style = document.createElement("style")
        style.id = RING_STYLE_ID
        root.appendChild(style)
    }
    if (style.textContent !== RING_CSS) style.textContent = RING_CSS
    const custom = document.getElementById(CUSTOM_CSS_STYLE_ID)
    if (custom && custom.parentNode) custom.parentNode.appendChild(custom)
}

export function applyCustomCss(css: string): void {
    const existing = document.getElementById(
        CUSTOM_CSS_STYLE_ID,
    ) as HTMLStyleElement | null
    if (!css) {
        existing?.remove()
        return
    }
    const root = styleRoot()
    if (!root) return
    let style = existing
    if (!style || !style.isConnected) {
        style = document.createElement("style")
        style.id = CUSTOM_CSS_STYLE_ID
        root.appendChild(style)
    }
    if (style.textContent !== css) style.textContent = css
}
