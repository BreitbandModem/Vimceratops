/** Failure diagnostics for the live matrix probe.
 *
 * A failing case writes a self-contained bundle under `artifacts-live/debug/`:
 * the error, page/extension state, the DOM oracle's block/selection view, HTML
 * snippets around the active block and page body, the case action timeline,
 * and (when available) a screenshot. The JSON is meant to be handed to an
 * agent or inspected with jq; the HTML is a human-readable view of the same
 * data. Capturing diagnostics is best effort and never replaces the original
 * test failure.
 */
import { mkdirSync, writeFileSync } from "fs"
import { join } from "path"
import type { LiveBrowser } from "./session"
import type { LiveTarget } from "./target"

export interface DebugArtifacts {
    json: string
    html?: string
    screenshot?: string
}

const PAGE_SNAPSHOT_SCRIPT = `
return (() => {
    const trunc = (value, max) => {
        const text = String(value ?? "")
        if (text.length <= max) return text
        return text.slice(0, max) +
            "\\n… [truncated " + (text.length - max) + " chars]"
    }
    const rectOf = el => {
        try {
            const rect = el.getBoundingClientRect()
            return {
                x: Math.round(rect.x),
                y: Math.round(rect.y),
                width: Math.round(rect.width),
                height: Math.round(rect.height),
            }
        } catch (_) {
            return null
        }
    }
    const describeElement = el => {
        if (!el) return null
        const text = typeof el.textContent === "string" ? el.textContent : ""
        return {
            tag: el.tagName ? el.tagName.toLowerCase() : null,
            id: el.id || null,
            className: typeof el.className === "string"
                ? el.className
                : null,
            contentEditable: el.getAttribute?.("contenteditable"),
            dataBlockId: el.getAttribute?.("data-block-id"),
            dataContentEditableLeaf:
                el.getAttribute?.("data-content-editable-leaf"),
            roleDescription: el.getAttribute?.("aria-roledescription"),
            placeholder: el.getAttribute?.("placeholder"),
            textContent: trunc(text, 240),
            rect: rectOf(el),
        }
    }
    const describeNode = node => {
        if (!node) return null
        if (node.nodeType === Node.TEXT_NODE) {
            return {
                nodeType: "text",
                text: trunc(node.textContent ?? "", 240),
                parent: describeElement(node.parentElement),
            }
        }
        if (node.nodeType === Node.ELEMENT_NODE) {
            return {
                nodeType: "element",
                ...describeElement(node),
            }
        }
        return { nodeType: node.nodeType }
    }
    const safe = fn => {
        try {
            return fn()
        } catch (error) {
            return { error: String(error) }
        }
    }
    const TITLE_SELECTOR =
        '[aria-roledescription="page title"], [placeholder="New page"], ' +
        '[placeholder="Untitled"], .notion-page-title, .notion-page-title-text'
    const LEAF = '[data-content-editable-leaf="true"]'
    const EDITABLE = '[contenteditable="true"]'
    const isTitle = el => {
        if (!el) return false
        try {
            return !!(el.matches?.(TITLE_SELECTOR) ||
                el.closest?.(TITLE_SELECTOR))
        } catch (_) {
            return false
        }
    }
    const ownLeaf = block => {
        if (block.matches(LEAF)) return block
        for (const leaf of Array.from(block.querySelectorAll(LEAF))) {
            const owner = leaf.closest("[data-block-id]")
            if (owner === block) return leaf
        }
        for (const leaf of Array.from(block.querySelectorAll(EDITABLE))) {
            const owner = leaf.closest("[data-block-id]")
            if (owner === block) return leaf
        }
        if (block.matches(EDITABLE)) return block
        return null
    }
    const active = document.activeElement
    const selection = document.getSelection()
    const selectedElement =
        selection && selection.focusNode
            ? (selection.focusNode.nodeType === Node.ELEMENT_NODE
                ? selection.focusNode
                : selection.focusNode.parentElement)
            : null
    const activeLeaf = (selectedElement &&
            (selectedElement.closest(LEAF) ||
                selectedElement.closest(EDITABLE))) ||
        (active && (active.closest(LEAF) || active.closest(EDITABLE))) ||
        null
    const activeBlock = activeLeaf?.closest("[data-block-id]") ||
        active?.closest("[data-block-id]") ||
        null
    const title = document.querySelector(TITLE_SELECTOR)
    const root = document.querySelector(
        ".notion-page-content, #notion-root, [data-vimceratops-live-root]",
    )
    const blockNodes = Array.from(document.querySelectorAll("[data-block-id]"))
    const blocks = blockNodes.slice(0, 250).map(block => {
        const leaf = ownLeaf(block)
        return {
            id: block.getAttribute("data-block-id"),
            className: typeof block.className === "string"
                ? block.className
                : null,
            inPageContent: !!block.closest(".notion-page-content"),
            isTitle: isTitle(block) || isTitle(leaf),
            leaf: describeElement(leaf),
            rect: rectOf(block),
            text: trunc(leaf?.textContent ?? block.textContent ?? "", 240),
        }
    })
    const probe = window.__vimLive
    const probeState = probe ? {
        debug: safe(() => JSON.parse(probe.debug())),
        docText: safe(() => probe.docText()),
        docJSON: safe(() => JSON.parse(probe.docJSON())),
        selectionJSON: safe(() => JSON.parse(probe.selectionJSON())),
        caret: safe(() => probe.caret()),
        blockCount: safe(() => probe.blockCount()),
    } : null
    const html = {
        title: title ? trunc(title.outerHTML, 8000) : null,
        activeElement: active?.outerHTML
            ? trunc(active.outerHTML, 12000)
            : null,
        activeLeaf: activeLeaf?.outerHTML
            ? trunc(activeLeaf.outerHTML, 12000)
            : null,
        activeBlock: activeBlock?.outerHTML
            ? trunc(activeBlock.outerHTML, 16000)
            : null,
        pageContent: root?.outerHTML ? trunc(root.outerHTML, 80000) : null,
    }
    return {
        url: location.href,
        documentTitle: document.title,
        readyState: document.readyState,
        viewport: {
            width: window.innerWidth,
            height: window.innerHeight,
            scrollX: window.scrollX,
            scrollY: window.scrollY,
        },
        fieldMode: document.documentElement.dataset.vimceratopsFieldMode ??
            null,
        guestReady:
            document.documentElement.dataset.vimceratopsGuestReady ?? null,
        activeElement: describeElement(active),
        selection: selection ? {
            type: selection.type ?? null,
            isCollapsed: selection.isCollapsed ?? null,
            anchorNode: describeNode(selection.anchorNode),
            anchorOffset: selection.anchorOffset ?? null,
            focusNode: describeNode(selection.focusNode),
            focusOffset: selection.focusOffset ?? null,
            text: trunc(selection.toString(), 500),
        } : null,
        probe: probeState,
        counts: {
            dataBlockIdNodes: blockNodes.length,
            blocksWithOwnLeaf: blockNodes.filter(block => !!ownLeaf(block))
                .length,
            titleMatches: document.querySelectorAll(TITLE_SELECTOR).length,
        },
        titleCandidates: Array.from(
            document.querySelectorAll(TITLE_SELECTOR),
        ).slice(0, 20).map(describeElement),
        blocks,
        html,
    }
})()
`

function escapeHtml(value: string): string {
    return value
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
}

function serializeError(error: unknown): Record<string, unknown> {
    if (error instanceof Error) {
        return {
            name: error.name,
            message: error.message,
            stack: error.stack,
        }
    }
    return { message: String(error) }
}

function safeName(caseId: string): string {
    return caseId.replace(/[^a-zA-Z0-9._-]+/g, "_") || "case"
}

export async function captureLiveDebug(options: {
    caseId: string
    siteId: string
    error: unknown
    outDir: string
    target: LiveTarget
    browser: LiveBrowser
}): Promise<DebugArtifacts> {
    const { caseId, siteId, error, outDir, target, browser } = options
    mkdirSync(outDir, { recursive: true })
    const baseName = safeName(caseId)
    const jsonPath = join(outDir, `${baseName}.json`)
    const htmlPath = join(outDir, `${baseName}.html`)
    const screenshotPath = join(outDir, `${baseName}.png`)
    const artifacts: DebugArtifacts = { json: jsonPath }

    let pageState: unknown
    try {
        await browser.switchToSite()
        pageState = await browser.driver.executeScript(
            PAGE_SNAPSHOT_SCRIPT,
        )
    } catch (captureError) {
        pageState = { error: String(captureError) }
    }

    let screenshotData: string | undefined
    try {
        await browser.switchToSite()
        screenshotData = (await browser.driver.takeScreenshot()) as string
        if (screenshotData) {
            writeFileSync(screenshotPath, Buffer.from(screenshotData, "base64"))
            artifacts.screenshot = screenshotPath
        }
    } catch (_) {
        // Screenshots are optional; the DOM and action log still help.
    }

    const extensionSettings = await browser.extensionSettings()
    const actions = target.actionLog()
    const debug = {
        site: siteId,
        case: caseId,
        capturedAt: new Date().toISOString(),
        error: serializeError(error),
        artifacts: {
            screenshot: artifacts.screenshot
                ? `${baseName}.png`
                : undefined,
        },
        page: pageState,
        extensionSettings,
        actions,
    }
    writeFileSync(jsonPath, JSON.stringify(debug, null, 2))

    const page = pageState as any
    const htmlSnippets: Array<[string, string | null | undefined]> = [
        ["Title", page?.html?.title],
        ["Active element", page?.html?.activeElement],
        ["Active leaf", page?.html?.activeLeaf],
        ["Active block", page?.html?.activeBlock],
        ["Page content", page?.html?.pageContent],
    ]
    const snippetSections = htmlSnippets
        .filter(([, snippet]) => typeof snippet === "string" && snippet)
        .map(([label, snippet]) => `
<h2>${escapeHtml(label)} HTML</h2>
<pre>${escapeHtml(snippet as string)}</pre>`)
        .join("\n")
    const htmlDocument = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>${escapeHtml(siteId)} ${escapeHtml(caseId)} failure</title>
<style>
body { font: 14px/1.45 system-ui, sans-serif; margin: 24px; max-width: 1200px; }
pre { background: #f4f4f4; padding: 12px; overflow: auto; white-space: pre-wrap; }
img { max-width: 100%; border: 1px solid #ccc; }
code { background: #f4f4f4; padding: 1px 4px; }
</style>
</head>
<body>
<h1>${escapeHtml(siteId)} live matrix: ${escapeHtml(caseId)}</h1>
<p><strong>Error:</strong> <code>${escapeHtml(
        serializeError(error).message as string,
    )}</code></p>
${artifacts.screenshot
        ? `<h2>Screenshot</h2><img src="${escapeHtml(baseName)}.png" alt="failure screenshot">`
        : ""}
<h2>State</h2>
<pre>${escapeHtml(JSON.stringify(pageState, null, 2))}</pre>
<h2>Extension settings</h2>
<pre>${escapeHtml(JSON.stringify(extensionSettings, null, 2))}</pre>
<h2>Actions</h2>
<pre>${escapeHtml(JSON.stringify(actions, null, 2))}</pre>
${snippetSections}
</body>
</html>
`
    writeFileSync(htmlPath, htmlDocument)
    artifacts.html = htmlPath
    return artifacts
}
