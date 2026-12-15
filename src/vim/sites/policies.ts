/** Site policies for the opt-in Vim editor layer.
 *
 * This is the single profile mechanism for page truths: the separate
 * SurfaceProfile the design proposal sketched never materialised, so
 * everything about a particular site lives here — how to recognise its
 * editing surface, how its editing units are laid out, which semantic
 * operations can only be expressed as native keys, and the small number of
 * structural edits that need the page's own handlers. The surface drivers
 * and the native lanes call these hooks at their convergence points;
 * commands and the router stay site-agnostic. Resolution order is:
 *
 * 1. site-specific motion/key overrides (preferKeys, units, boundary keys);
 * 2. an explicit site edit hook (history, openLine, insertText, replaceText,
 *    deleteLine);
 * 3. the generic DOM command;
 * 4. the generic key fallback for key-only targets in the command router.
 *
 * The Docs key recipe is adapted from Vim-For-Docs
 * (Greenstorm5417/Vim-For-Docs, Apache-2.0), whose accessibility surface
 * and event shape are the reference implementation. The dispatcher itself
 * lives in `dom.ts` and stays site-neutral.
 */

import {
    BlockCaretModel,
    BlockPoint,
    blockBoundary,
    blockIsEmpty,
    blockPointToDom,
    buildBlockText,
    caretBlock,
} from "../dom/model"
import {
    SyntheticKey,
    deleteRichSelection,
    dispatchSyntheticInsert,
    dispatchSyntheticKey,
} from "../dom/keys"
import { OpenLineNewline, settings, siteOpenLineNewline } from "../../settings"
import { SemanticKey, genericKeys } from "./keys"

import { isDomEditor } from "../native_selection"
export interface SitePolicy {
    id: string
    /** Native keys are the only channel here: the visible DOM is a window,
     * not the document, and no model surface can serve it (Docs). */
    keyOnly?: boolean
    /** How long the page may take to apply a synthetic edit, in ms. Notion
     * commits its edits on a later task, so its key handlers need a wait. */
    settleMs?: number
    /** The newline `o`/`O` should insert here. Absent means the global
     * setting; `paragraph` keeps a site's Enter-splits-a-block behaviour. */
    openLineNewline?: OpenLineNewline
    /** Overrides of the generic semantic-to-key table. */
    keys?: Partial<Record<SemanticKey, SyntheticKey | SyntheticKey[]>>
    /** Extra selector for site-rendered inline code elements, if the site
     * turns `code` into a custom DOM wrapper instead of <code>. */
    codeSpanSelector?: string
    /** Vertical line-motion target outside the editing units, such as a
     * page title next to the document body. */
    lineNeighbor?(
        e: HTMLElement,
        model: BlockCaretModel,
        direction: "next_line" | "previous_line",
    ): BlockPoint | null
    /** Operations that should use keys even when the windowed DOM model
     * could answer them, because the page's own caret knows the whole doc. */
    preferKeys?: SemanticKey[]
    /** Pure predicate on the resolved target element. */
    match(elem: HTMLElement): boolean
    /** Ordered editing units for multi-root editors (Notion). */
    units?(elem: HTMLElement): HTMLElement[] | null
    /** Undo/redo through the site's own channel when execCommand is wrong. */
    history?(e: HTMLElement, operation: "undo" | "redo"): boolean | null
    /** O/o through the site's own caret and keys. */
    openLine?(e: HTMLElement, before: boolean): Promise<boolean> | null
    /** Insert text through the site's own write channel. */
    insertText?(e: HTMLElement, text: string): Promise<boolean> | null
    /** Replace selected text through the site's own write channels. */
    replaceText?(e: HTMLElement, text: string): Promise<boolean> | null
    /** dd for a block editor that removes empty blocks with its own key. */
    deleteLine?(e: HTMLElement): Promise<boolean> | null
}

function selectionElement(e: HTMLElement): HTMLElement | null {
    const selection = e.ownerDocument.getSelection()
    const node = selection?.focusNode || selection?.anchorNode
    if (!node || node.ownerDocument !== e.ownerDocument) return null
    return node.nodeType === Node.ELEMENT_NODE
        ? node as HTMLElement
        : node.parentElement
}

function editingLeaf(unit: HTMLElement): HTMLElement {
    return unit.querySelector<HTMLElement>(
        '[data-content-editable-leaf="true"]',
    ) || unit.querySelector<HTMLElement>('[contenteditable="true"]') || unit
}

function notionBlock(elem: HTMLElement): HTMLElement | null {
    const element = selectionElement(elem) || elem
    return element.closest<HTMLElement>("[data-block-id]")
}

const NOTION_TITLE_SELECTOR =
    '[aria-roledescription="page title"], [placeholder="New page"], ' +
    '[placeholder="Untitled"], .notion-page-title, .notion-page-title-text'
const NOTION_PAGE_SELECTOR =
    ".notion-page-content, #notion-root, [data-vimceratops-live-root]"

function notionBodyBlocks(elem: HTMLElement): HTMLElement[] {
    const doc = elem.ownerDocument
    const page = elem.closest?.<HTMLElement>(NOTION_PAGE_SELECTOR) ??
        elem.querySelector?.<HTMLElement>(NOTION_PAGE_SELECTOR) ??
        doc.querySelector<HTMLElement>(NOTION_PAGE_SELECTOR)
    const root = page ?? doc
    return Array.from(
        root.querySelectorAll<HTMLElement>("[data-block-id]"),
    ).filter(block =>
        !block.closest?.(NOTION_TITLE_SELECTOR) &&
        !block.querySelector?.(NOTION_TITLE_SELECTOR) &&
        !!block.querySelector('[contenteditable="true"]'))
}

function notionUnits(elem: HTMLElement): HTMLElement[] | null {
    // The title is a separate editable leaf outside the page body; never
    // include it as a body line. Scope to the page content when present so
    // unrelated [data-block-id] chrome (sidebar pages, etc.) stays out.
    if (elem.closest?.(NOTION_TITLE_SELECTOR)) return null
    const blocks = notionBodyBlocks(elem)
    return blocks.length ? blocks : null
}

function notionTitleLeaf(elem: HTMLElement): HTMLElement | null {
    const doc = elem.ownerDocument
    for (const candidate of Array.from(
        doc.querySelectorAll<HTMLElement>(NOTION_TITLE_SELECTOR),
    )) {
        if (candidate.matches?.('[data-content-editable-leaf="true"]') ||
            (candidate.matches?.('[contenteditable="true"]') &&
                isDomEditor(candidate)))
            return candidate
        const leaf = candidate.querySelector<HTMLElement>(
            '[data-content-editable-leaf="true"]',
        ) || candidate.querySelector<HTMLElement>('[contenteditable="true"]')
        if (leaf) return leaf
    }
    return null
}

function notionBodyLeaves(elem: HTMLElement): HTMLElement[] {
    return notionBodyBlocks(elem)
        .map(block => editingLeaf(block))
        .filter(leaf => !!leaf)
}

function notionLineNeighbor(
    e: HTMLElement,
    model: BlockCaretModel,
    direction: "next_line" | "previous_line",
): BlockPoint | null {
    const current = selectionElement(e) || model.block
    const inTitle = !!(
        current?.closest?.(NOTION_TITLE_SELECTOR) ||
        model.block?.closest?.(NOTION_TITLE_SELECTOR) ||
        model.block?.matches?.(NOTION_TITLE_SELECTOR)
    )
    const title = notionTitleLeaf(e)
    const body = notionBodyLeaves(e)
    if (inTitle) {
        if (direction !== "next_line" || !body.length) return null
        const first = body[0]
        return {
            block: first,
            offset: Math.min(model.textOffset, buildBlockText(first).text.length),
        }
    }
    if (direction === "previous_line" && title && body.length) {
        const first = body[0]
        const onFirst = model.block === first ||
            model.block?.contains?.(first) ||
            first.contains(model.block)
        if (!onFirst) return null
        return {
            block: title,
            offset: Math.min(model.textOffset, buildBlockText(title).text.length),
        }
    }
    return null
}

function currentUnit(e: HTMLElement, units: HTMLElement[]): HTMLElement | null {
    const fromSelection = (selectionElement(e) || e)
        .closest<HTMLElement>("[data-block-id]")
    if (fromSelection) {
        const found = units.find(unit =>
            unit === fromSelection || unit.contains(fromSelection) ||
            fromSelection.contains(unit))
        if (found) return found
    }
    return null
}

function isJiraEditor(elem: HTMLElement): boolean {
    if (!isDomEditor(elem) || !elem.closest(".ProseMirror")) return false
    try {
        const host = elem.ownerDocument.defaultView?.location.hostname ?? ""
        return /(^|\.)atlassian\.net$/i.test(host)
    } catch (_) {
        return false
    }
}

function jiraHistory(
    e: HTMLElement,
    operation: "undo" | "redo",
): boolean | null {
    // Jira's ProseMirror serves undo from its own keymap, not from native
    // execCommand (which reports false and changes nothing). Redo is on
    // Ctrl+Y in Jira Cloud, unlike the generic Ctrl+Shift+Z.
    return dispatchSiteKey(e, operation)
}

function notionHistory(
    e: HTMLElement,
    operation: "undo" | "redo",
): boolean | null {
    return dispatchSiteKey(e, operation)
}

/** dd on a block editor: clear the block through the page's own delete,
 * then one Backspace at the now-empty block's start so the page removes
 * the block itself. */
function notionDeleteLine(e: HTMLElement): Promise<boolean> | null {
    const block = caretBlock(e)
    if (!block) return Promise.resolve(false)
    return (async () => {
        const selection = e.ownerDocument.getSelection()
        if (!blockIsEmpty(block)) {
            selection.selectAllChildren(block)
            const deleted = await deleteRichSelection(e,
                () => e.ownerDocument.execCommand("delete"))
            if (!deleted) return false
            await new Promise<void>(resolve => setTimeout(resolve, 0))
        }
        const [node, offset] = blockBoundary(block, false)
        selection.setBaseAndExtent(node, offset, node, offset)
        await new Promise<void>(resolve => setTimeout(resolve, 0))
        const consumed = dispatchSyntheticKey(e, "Backspace")
        await new Promise<void>(resolve => setTimeout(resolve, 0))
        return consumed || !block.isConnected
    })()
}

function docsOpenLine(
    e: HTMLElement,
    before: boolean,
): Promise<boolean> | null {
    const newline = openLineKeyFor(e)
    // Docs splits at the line start but leaves the caret in the pushed down
    // line; ArrowUp moves it into the new empty line above.
    return dispatchSiteKeys(
        e,
        before
            ? [{ key: "Home" }, newline, { key: "ArrowUp" }]
            : [{ key: "End" }, newline],
        undefined,
        true,
    )
}

function docsInsertText(
    e: HTMLElement,
    text: string,
): Promise<boolean> | null {
    return dispatchSyntheticInsert(e, text)
}

function docsReplaceText(
    e: HTMLElement,
    text: string,
): Promise<boolean> | null {
    return (async () => {
        const deleted = await deleteRichSelection(e,
            () => e.ownerDocument.execCommand("delete"))
        if (!deleted) return false
        await new Promise<void>(resolve => setTimeout(resolve, 0))
        return dispatchSyntheticInsert(e, text)
    })()
}

function docsHistory(
    e: HTMLElement,
    operation: "undo" | "redo",
): boolean | null {
    const doc = e.ownerDocument.defaultView?.frameElement?.ownerDocument
        ?? e.ownerDocument
    const iconClass = historyMenuItems[operation]
    const findItem = (): HTMLElement | null => {
        for (const icon of Array.from(doc.querySelectorAll(`.docs-icon-img.${iconClass}`))) {
            const item = icon.closest<HTMLElement>(".goog-menuitem")
            if (item) return item
        }
        return null
    }
    let item = findItem()
    if (!item) {
        const editMenu = Array.from(doc.querySelectorAll<HTMLElement>(".menu-button"))
            .find(button => button.textContent?.trim() === "Edit")
        if (!editMenu) return false
        simulateMouseClick(editMenu)
        item = findItem()
    }
    if (!item) return false
    simulateMouseClick(item)
    return true
}

const docs: SitePolicy = {
    id: "docs",
    match(elem) {
        try {
            return !!elem.ownerDocument.defaultView?.frameElement
                ?.classList.contains("docs-texteventtarget-iframe")
        } catch (_) {
            return false
        }
    },
    keyOnly: true,
    // The accessibility mirror is windowed around the caret: only the
    // page's own Ctrl+Home/End reaches the document's true edges.
    preferKeys: ["document_start", "document_end"],
    history: docsHistory,
    openLine: docsOpenLine,
    insertText: docsInsertText,
    replaceText: docsReplaceText,
}

const jira: SitePolicy = {
    id: "jira",
    // Jira's editor transaction handlers refocus the view and can commit an
    // edit on a later task, so wait for the rendered change before falling
    // back to a raw DOM edit.
    settleMs: 250,
    // Jira splits blocks with Enter, but soft `o`/`O` works: Enter on the
    // empty soft line promotes it to the split (see promoteSoftLine).
    keys: {
        redo: [{ key: "y", ctrlKey: true }],
    },
    match: isJiraEditor,
    history: jiraHistory,
}

/** Ace renders the document itself and mirrors only the visible lines into
 * its hidden textarea. The model surface serves both reads and writes, so
 * no policy is left here: the site layer keeps only page truths that cannot
 * be expressed through an editor API. */

const notion: SitePolicy = {
    id: "notion",
    // Notion applies synthetic keydown edits after the event returns, so
    // openLine, break promotion, and deletes must wait for the commit.
    settleMs: 80,
    // A Notion line is a block: plain Enter splits it into the block above or
    // below instead of inserting a soft line break inside the current block.
    openLineNewline: "paragraph",
    codeSpanSelector: ".notion-inline-code-container",
    // Notion keeps its own history; native execCommand never reaches it.
    keys: {
        undo: [{ key: "z", ctrlKey: true }],
        redo: [{ key: "z", ctrlKey: true, shiftKey: true }],
    },
    match(elem) {
        if (!isDomEditor(elem)) return false
        return !!notionBlock(elem)
    },
    units: notionUnits,
    lineNeighbor: notionLineNeighbor,
    history: notionHistory,
    deleteLine: notionDeleteLine,
}

export const sitePolicies: SitePolicy[] = [jira, notion, docs]

/** The first policy matching the resolved target, or null. */
export function sitePolicy(e: HTMLElement | null | undefined): SitePolicy | null {
    if (!e) return null
    for (const policy of sitePolicies) {
        try {
            if (policy.match(e)) return policy
        } catch (_) {
            // A malformed page must never throw into the editor loop.
        }
    }
    return null
}

export function siteKeyOnly(e: HTMLElement | null | undefined): boolean {
    return !!sitePolicy(e)?.keyOnly
}

/** Extra time the page may take to apply a synthetic edit. Zero for pages
 * that act inside the keydown; Notion returns first and commits later. */
export function siteSettleMs(e: HTMLElement | null | undefined): number {
    return sitePolicy(e)?.settleMs ?? 0
}

function documentHost(e: HTMLElement): string {
    try {
        return e.ownerDocument.defaultView?.location.hostname ?? ""
    } catch (_) {
        return ""
    }
}

/** The newline `o`/`O` insert here: a user's per-site rule first, then the
 * site's built-in policy, then the global setting. */
export function openLineNewlineFor(e: HTMLElement): OpenLineNewline {
    return siteOpenLineNewline(documentHost(e))
        ?? sitePolicy(e)?.openLineNewline
        ?? settings.openLineNewline
}

/** The synthetic key that opens a line: Shift+Enter for a soft break,
 * Enter for a paragraph split. */
export function openLineKeyFor(e: HTMLElement): SyntheticKey {
    return openLineNewlineFor(e) === "soft"
        ? { key: "Enter", shiftKey: true }
        : { key: "Enter" }
}

/** The editable leaf blocks of a multi-root editor, in document order.
 * Visual-line mode needs the whole document, not only the focused leaf. */
export function siteLineBlocks(e: HTMLElement | null | undefined): HTMLElement[] | null {
    if (!e) return null
    const units = sitePolicy(e)?.units?.(e)
    if (!units?.length) return null
    const blocks: HTMLElement[] = []
    for (const unit of units) {
        const leaf = editingLeaf(unit)
        if (leaf && leaf.isConnected && !blocks.includes(leaf)) blocks.push(leaf)
    }
    return blocks.length ? blocks : null
}

function policyKeys(e: HTMLElement, op: SemanticKey): SyntheticKey[] {
    const policy = sitePolicy(e)
    const override = policy?.keys?.[op]
    if (override) return Array.isArray(override) ? override : [override]
    // O/o resolve their newline at call time: the global default can be
    // overridden per site.
    if (op === "open_below") return [{ key: "End" }, openLineKeyFor(e)]
    if (op === "open_above") return [{ key: "Home" }, openLineKeyFor(e)]
    return genericKeys[op] || []
}

function dispatchSiteKeys(
    e: HTMLElement,
    keys: SyntheticKey[],
    target?: HTMLElement,
): boolean
function dispatchSiteKeys(
    e: HTMLElement,
    keys: SyntheticKey[],
    target: HTMLElement | undefined,
    pause: true,
): Promise<boolean>
function dispatchSiteKeys(
    e: HTMLElement,
    keys: SyntheticKey[],
    target?: HTMLElement,
    pause = false,
): boolean | Promise<boolean> {
    if (!pause) {
        if (!keys.length) return false
        for (const key of keys) dispatchSyntheticKey(e, key, false, target)
        return true
    }
    return (async () => {
        if (!keys.length) return false
        for (const key of keys) {
            dispatchSyntheticKey(e, key)
            await new Promise<void>(resolve => setTimeout(resolve, 0))
        }
        return true
    })()
}

/** Dispatch one semantic operation through the site's native-key table.
 * Returns whether at least one key was sent; pages remain free to ignore
 * synthetic events, which callers cannot detect without a readback. */
export function dispatchSiteKey(
    e: HTMLElement,
    op: SemanticKey,
    target?: HTMLElement,
): boolean {
    return dispatchSiteKeys(e, policyKeys(e, op), target)
}

/** True when the site wants this operation sent as keys before the DOM
 * path runs, and the keys were dispatched. */
export function dispatchPreferredSiteKey(
    e: HTMLElement,
    op: SemanticKey,
): boolean {
    return !!sitePolicy(e)?.preferKeys?.includes(op) && dispatchSiteKey(e, op)
}

/** Run a site's O/o hook, or null when it has no special channel. */
export function siteOpenLine(
    e: HTMLElement,
    before: boolean,
): Promise<boolean> | null {
    return sitePolicy(e)?.openLine?.(e, before) ?? null
}

/** Run a site's replacement hook, or null when the DOM path should run. */
export function siteReplaceText(
    e: HTMLElement,
    text: string,
): Promise<boolean> | null {
    return sitePolicy(e)?.replaceText?.(e, text) ?? null
}

function siteCaret(e: HTMLElement, point: BlockPoint): boolean {
    const [node, offset] = blockPointToDom(point.block, point.offset)
    if (!node || node.ownerDocument !== e.ownerDocument) return false
    const leaf = point.block.closest<HTMLElement>('[contenteditable="true"]')
        || point.block
    if (leaf !== e && typeof leaf.focus === "function") leaf.focus()
    const selection = e.ownerDocument.getSelection()
    selection.setBaseAndExtent(node, offset, node, offset)
    return true
}

/** Unit-walk targets for multi-root editors: paragraph and document
 * motions across the policy's units, clamped to the units the page has
 * rendered. Returns null when the generic block model should handle the
 * motion, or when there is nowhere further to go. */
export function siteMotionTarget(
    e: HTMLElement,
    model: BlockCaretModel,
    motion: string,
): BlockPoint | null {
    const units = sitePolicy(e)?.units?.(e)
    if (!units?.length) return null
    const current = currentUnit(e, units)
    if (!current) return null
    const index = units.indexOf(current)
    if (index < 0) return null
    switch (motion) {
        case "next_paragraph": {
            const next = units[index + 1]
            return next ? { block: editingLeaf(next), offset: 0 } : null
        }
        case "previous_paragraph": {
            if (model.textOffset > 0) return null
            const previous = units[index - 1]
            return previous ? { block: editingLeaf(previous), offset: 0 } : null
        }
        case "document_start": {
            if (index <= 0) return null
            return { block: editingLeaf(units[0]), offset: 0 }
        }
        case "document_end": {
            if (index >= units.length - 1) return null
            const last = editingLeaf(units[units.length - 1])
            return { block: last, offset: buildBlockText(last).text.length }
        }
        default:
            return null
    }
}

/** Move the selection onto a unit-walk target, focusing the neighbouring
 * editor so typing continues there. */
export function setSiteCaret(e: HTMLElement, point: BlockPoint): boolean {
    return siteCaret(e, point)
}

/** Resolve a vertical motion that crosses into or out of a site's auxiliary
 * field (for Notion, the page title next to the body). */
export function siteLineNeighbor(
    e: HTMLElement,
    model: BlockCaretModel,
    direction: "next_line" | "previous_line",
): BlockPoint | null {
    return sitePolicy(e)?.lineNeighbor?.(e, model, direction) ?? null
}

/** Cross a block boundary with the page's own key handler, which preserves
 * the column and moves focus. The dispatch target is the selection's
 * element, never `activeElement`: Notion can focus an overlay while the
 * caret is live in a block. */
export function dispatchSiteBoundaryKey(
    e: HTMLElement,
    direction: "forward" | "backward",
): boolean {
    if (!sitePolicy(e)?.units) return false
    const target = selectionElement(e)
    if (!target) return false
    return dispatchSiteKey(
        e,
        direction === "forward" ? "next_line" : "previous_line",
        target,
    )
}

/** Run a site's line-delete hook, or null when the generic DOM path
 * should handle the line. */
export function siteDeleteLine(
    e: HTMLElement,
): Promise<boolean> | null {
    return sitePolicy(e)?.deleteLine?.(e) ?? null
}

/** Run a site's insert hook, or null when the caller should use its DOM
 * edit. A site without the hook never gets another site's write channel. */
export function siteInsertText(
    e: HTMLElement,
    text: string,
): Promise<boolean> | null {
    return sitePolicy(e)?.insertText?.(e, text) ?? null
}

const historyMenuItems = {
    undo: "docs-icon-editors-ia-undo",
    redo: "docs-icon-editors-ia-redo",
}

function simulateMouseClick(element: HTMLElement) {
    const doc = element.ownerDocument
    for (const type of ["mouseover", "mousedown", "mouseup", "click"]) {
        const event = doc.createEvent("MouseEvents")
        event.initMouseEvent(
            type, true, true, doc.defaultView, 1, 0, 0, 0, 0,
            false, false, false, false, 0, null,
        )
        element.dispatchEvent(event)
    }
}

/** Run a site's history hook, or null for the native execCommand path. */
export function siteHistory(
    e: HTMLElement,
    operation: "undo" | "redo",
): boolean | null {
    return sitePolicy(e)?.history?.(e, operation) ?? null
}
