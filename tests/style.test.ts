import {
    CUSTOM_CSS_STYLE_ID,
    RING_STYLE_ID,
    applyCustomCss,
    applyRingStyles,
} from "../src/style"

afterEach(() => {
    document.getElementById(CUSTOM_CSS_STYLE_ID)?.remove()
    document.getElementById(RING_STYLE_ID)?.remove()
})

test("injects, updates and removes the user stylesheet", () => {
    applyCustomCss("body { color: red }")
    const style = document.getElementById(
        CUSTOM_CSS_STYLE_ID,
    ) as HTMLStyleElement | null
    expect(style).not.toBeNull()
    expect(style?.tagName).toBe("STYLE")
    expect(style?.textContent).toBe("body { color: red }")

    applyCustomCss("body { color: blue }")
    expect(document.getElementById(CUSTOM_CSS_STYLE_ID)?.textContent).toBe(
        "body { color: blue }",
    )

    applyCustomCss("")
    expect(document.getElementById(CUSTOM_CSS_STYLE_ID)).toBeNull()
})

test("closing tags in user CSS stay text", () => {
    applyCustomCss("body::after { content: '</style>' }")
    const style = document.getElementById(CUSTOM_CSS_STYLE_ID)
    expect(style?.textContent).toBe("body::after { content: '</style>' }")
    expect(style?.children.length).toBe(0)
})

test("the built-in ring is added on demand and removed when off", () => {
    applyRingStyles(true)
    const ring = document.getElementById(RING_STYLE_ID)
    expect(ring).not.toBeNull()
    expect(ring?.textContent).toContain(
        "html[data-vimceratops-field-mode]",
    )
    expect(ring?.textContent).toContain(
        'html[data-vimceratops-field-mode="operator"]',
    )

    applyRingStyles(false)
    expect(document.getElementById(RING_STYLE_ID)).toBeNull()
})

test("the custom stylesheet stays after the built-in ring", () => {
    applyCustomCss("body { color: red }")
    applyRingStyles(true)
    const custom = document.getElementById(CUSTOM_CSS_STYLE_ID)
    const ring = document.getElementById(RING_STYLE_ID)
    expect(custom?.parentNode).toBe(ring?.parentNode)
    expect(
        custom!.compareDocumentPosition(ring!) & Node.DOCUMENT_POSITION_PRECEDING,
    ).not.toBe(0)
})
