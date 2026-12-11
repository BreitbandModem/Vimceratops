/** Badge palette and colour helpers shared by the content UI and the options
 * page. Keeping the defaults here lets the options page show the real
 * starting palette without importing the content script. */

import { Mode } from "./state"

export const BADGE_COLOURS: Record<Mode, string> = {
    insert: "#40a02b",
    normal: "#1e66f5",
    visual: "#8839ef",
    visualline: "#8839ef",
    operator: "#df8e1d",
    char: "#df8e1d",
}

/** Text drawn in the badge for each mode. Shared with the options page, which
 * previews the badge beside each colour picker. */
export const BADGE_LABELS: Record<Mode, string> = {
    insert: "INSERT",
    normal: "NORMAL",
    visual: "VISUAL",
    visualline: "VISUAL LINE",
    operator: "OPERATOR",
    char: "CHAR",
}

/** Black or white text for a badge background, so a custom colour stays
 * readable. Accepts #rgb, #rrggbb and #rrggbbaa. */
export function textColourFor(background: string): string {
    const hex = background.trim().replace(/^#/, "")
    const expanded =
        hex.length === 3
            ? hex
                  .split("")
                  .map(part => part + part)
                  .join("")
            : hex
    if (!/^[0-9a-f]{6}/i.test(expanded)) return "#ffffff"
    const r = parseInt(expanded.slice(0, 2), 16)
    const g = parseInt(expanded.slice(2, 4), 16)
    const b = parseInt(expanded.slice(4, 6), 16)
    const luminance = (0.299 * r + 0.587 * g + 0.114 * b) / 255
    return luminance > 0.6 ? "#111111" : "#ffffff"
}
