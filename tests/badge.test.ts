import { installHoverHide, refreshHover } from "../src/badge"

test("hover hides the badge and leave restores it", () => {
    const badge = document.createElement("div")
    installHoverHide(badge)

    badge.dispatchEvent(new MouseEvent("mouseenter"))
    expect(badge.style.opacity).toBe("0")

    badge.dispatchEvent(new MouseEvent("mouseleave"))
    expect(badge.style.opacity).toBe("")
})

test("repaint clears a stale opacity when the pointer is not over the badge", () => {
    const badge = document.createElement("div")
    installHoverHide(badge)
    badge.style.setProperty("opacity", "0", "important")

    refreshHover(badge)
    expect(badge.style.opacity).toBe("")
})
