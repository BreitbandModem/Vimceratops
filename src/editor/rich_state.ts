/** Shared state and the DOM projection for the rich adapter.
 *
 * The projection is the read side: it turns the caret and selection into the
 * shared `LineEditor`, remembers whole-line selections between commands and
 * renders a model mutation back into the page's DOM selection. Everything
 * substrate-specific about rich text stays here or in the page recipes.
 */
import { Point } from "./contract"
import { LineEditor } from "./line_editor"
import {
    EditorLine,
    blockCaret,
    blockCaretAt,
    blockLines,
    blockPointToDom,
    blockPointToDomBefore,
    buildBlockText,
    caretEditor,
    editorLineAtCaret,
    lineContentEnd,
    lineContentStart,
    lineIndexAt,
    lineTextEnd,
    lineTextStart,
    lineWiseEnd,
    lineWiseStart,
    multiBlockContainer,
} from "../vim/dom/model"
import { revealCaret } from "../vim/reveal"
import { siteKeyOnly, siteLineBlocks } from "../vim/sites/policies"

export interface LineSelectionState {
    anchor: number
    head: number
    reversed: boolean
}

/** The stable editing root for line state. A multi-root page (Notion) can
 * move the resolved target from one leaf to its wrapper between commands, so
 * the selection is keyed by the shared scope, not by either leaf. */
function selectionRoot(element: HTMLElement): HTMLElement {
    const editable = element.closest<HTMLElement>('[contenteditable="true"]')
        ?? element
    const block = editable.closest<HTMLElement>("[data-block-id]")
    const scope = multiBlockContainer(block?.parentElement)
    if (scope && scope !== editable) return scope
    return editable
}

/** Editable leaves under separate block wrappers (Notion's multi-root
 * shape), or null for an ordinary single contenteditable root. */
function multiRootBlocks(root: HTMLElement): HTMLElement[] | null {
    const leaves = Array.from(
        root.querySelectorAll<HTMLElement>('[contenteditable="true"]'),
    ).filter(leaf => !leaf.querySelector('[contenteditable="true"]'))
    const units = leaves.filter(leaf => !!leaf.closest("[data-block-id]"))
    return units.length ? units : null
}

/** The pill containing the whole selection, if the selection stays inside
 * one inline token. Token editors ignore a delete for such a selection, so
 * the atom itself must go through their native channel. */
export function selectedAtom(
    element: HTMLElement,
    range: Range,
): HTMLElement | null {
    let node: Node | null = range.commonAncestorContainer
    while (node && node !== element) {
        if (node.nodeType === Node.ELEMENT_NODE) {
            const atom = node as HTMLElement
            if (atom.getAttribute("role") === "listitem" &&
                atom.querySelector('[contenteditable="false"]') &&
                atom.contains(range.startContainer) &&
                atom.contains(range.endContainer)) {
                const value = buildBlockText(atom).text
                if (/[\s"]/.test(value)) return atom
                const segments = buildBlockText(atom).segments
                    .filter(segment => !segment.isBreak && segment.length > 0)
                const first = segments[0]
                const last = segments[segments.length - 1]
                if (!first || !last) return null
                const visible = element.ownerDocument.createRange()
                visible.setStart(first.node, 0)
                visible.setEnd(last.node, last.length)
                if (range.compareBoundaryPoints(
                        Range.START_TO_START, visible) <= 0 &&
                    range.compareBoundaryPoints(
                        Range.END_TO_END, visible) >= 0)
                    return atom
            }
        }
        node = node.parentNode
    }
    return null
}

const activeLineSelections = new WeakMap<HTMLElement, LineSelectionState>()

export class RichState {
    readonly element: HTMLElement
    /** Docs' accessibility mirror reads the page's selection as character
     * offsets; line endpoints must stay text nodes, never element-level. */
    readonly keyOnly: boolean
    linesCache: EditorLine[] = []

    constructor(element: HTMLElement) {
        this.element = element
        this.keyOnly = siteKeyOnly(element)
    }

    /** Resolved afresh: Notion re-renders and replaces block leaves after
     * edits/resets while the adapter stays cached for the editing root. */
    get root(): HTMLElement {
        return selectionRoot(this.element)
    }

    /** A multi-root editor (Notion) can refuse an element-level range around
     * its only editable leaf; a single line then needs text endpoints. Also
     * resolved afresh so a reset that replaces block elements never leaves
     * the line model pointed at detached leaves. */
    get lineBlocks(): HTMLElement[] | null {
        return siteLineBlocks(this.element) ?? multiRootBlocks(this.root)
    }

    get multiRoot(): boolean {
        return !!this.lineBlocks
    }

    /** Resolved afresh: a multi-root page can move the caret between leaves
     * while the same adapter is cached for the element. */
    get host(): HTMLElement {
        return caretEditor(this.element)
    }

    get lineSelection(): LineSelectionState | null {
        return activeLineSelections.get(this.root) ?? null
    }

    set lineSelection(value: LineSelectionState | null) {
        if (value) activeLineSelections.set(this.root, value)
        else activeLineSelections.delete(this.root)
    }
}

export function pointFor(
    state: RichState,
    lines: EditorLine[],
    node: Node,
    offset: number,
): Point | null {
    if (!state.host.contains(node)) return null
    const caret = blockCaretAt(state.host, node, offset)
    if (!caret) return null
    const index = lineIndexAt(lines, caret.block, caret.textOffset)
    if (index < 0) return null
    const line = lines[index]
    return {
        line: index,
        column: Math.max(
            0,
            Math.min(caret.textOffset - line.start, line.text.length),
        ),
    }
}

export function readModel(state: RichState): LineEditor | null {
    const host = state.host
    try {
        let lines: EditorLine[]
        let baseIndex = 0
        if (state.multiRoot) {
            // Notion's leaves are separate editing hosts; the line model
            // spans every rendered block, not only the focused leaf.
            const blocks = state.lineBlocks
            const caret = blockCaret(host)
            if (!blocks?.length) return null
            lines = blocks.flatMap(block => blockLines(block))
            if (caret) {
                baseIndex = lineIndexAt(
                    lines, caret.block, caret.textOffset)
                if (baseIndex < 0) {
                    if (!state.lineSelection) return null
                    baseIndex = state.lineSelection.head
                }
            } else if (state.lineSelection) {
                // Between block moves the focus can sit on a block wrapper,
                // where blockCaret has no leaf; the line state already knows
                // the focus line.
                baseIndex = state.lineSelection.head
            } else {
                return null
            }
        } else {
            const at = editorLineAtCaret(host)
            if (!at) return null
            lines = at.lines
            baseIndex = at.index
        }
        state.linesCache = lines
        const caret = blockCaret(host)
        let caretPoint: Point = { line: baseIndex, column: 0 }
        if (caret) {
            const line = lines[baseIndex]
            caretPoint = {
                line: baseIndex,
                column: Math.max(
                    0,
                    Math.min(caret.textOffset - line.start, line.text.length),
                ),
            }
        }
        let anchor = caretPoint
        let head = caretPoint
        const selection = host.ownerDocument.getSelection()
        if (
            !state.lineSelection &&
            selection &&
            !selection.isCollapsed &&
            selection.anchorNode &&
            selection.focusNode
        ) {
            const a = pointFor(
                state, lines, selection.anchorNode, selection.anchorOffset)
            const h = pointFor(
                state, lines, selection.focusNode, selection.focusOffset)
            if (a && h) {
                anchor = a
                head = h
            }
        }
        const model = new LineEditor(
            lines.map(line => line.text),
            anchor,
            head,
        )
        if (state.lineSelection) {
            const last = lines.length - 1
            const first = Math.max(0, Math.min(state.lineSelection.anchor, last))
            const focus = Math.max(0, Math.min(state.lineSelection.head, last))
            model.selectionKind = "line"
            model.lineReversed = state.lineSelection.reversed
            model.anchor = { line: first, column: 0 }
            model.head = { line: focus, column: 0 }
            model.caret = model.head
        }
        return model
    } catch (_) {
        return null
    }
}

/** Remember a line selection between calls, or drop it for a char one. */
export function syncLineSelection(state: RichState, model: LineEditor): void {
    state.lineSelection = model.selectionKind === "line"
        ? {
            anchor: model.anchor.line,
            head: model.head.line,
            reversed: model.lineReversed,
        }
        : null
}

export function domPoint(
    _state: RichState,
    lines: EditorLine[],
    point: Point,
): [Node, number] | null {
    const line = lines[Math.max(0, Math.min(point.line, lines.length - 1))]
    if (!line) return null
    const column = Math.max(0, Math.min(point.column, line.text.length))
    const [node, offset] = blockPointToDom(line.block, line.start + column)
    return node ? [node, offset] : null
}

export function domPointBefore(
    _state: RichState,
    lines: EditorLine[],
    point: Point,
): [Node, number] | null {
    const line = lines[Math.max(0, Math.min(point.line, lines.length - 1))]
    if (!line) return null
    const column = Math.max(0, Math.min(point.column, line.text.length))
    const [node, offset] = blockPointToDomBefore(
        line.block,
        line.start + column,
    )
    return node ? [node, offset] : null
}

export function render(state: RichState, model: LineEditor): void {
    const host = state.host
    const lines = state.linesCache
    const selection = host.ownerDocument.getSelection()
    if (!selection || !lines.length) return
    if (state.lineSelection) {
        const first = Math.min(
            state.lineSelection.anchor,
            state.lineSelection.head,
        )
        const last = Math.max(
            state.lineSelection.anchor,
            state.lineSelection.head,
        )
        const firstLine = lines[first]
        const lastLine = lines[last]
        if (!firstLine || !lastLine) return
        // Whole blocks select structurally between their parent's children,
        // so the e2e matrix sees the same element-level range the old line
        // lane wrote; soft lines select their text.
        const boundary = (block: HTMLElement, after: boolean): [Node, number] => {
            const parent = block.parentNode ?? host
            const index = Array.prototype.indexOf.call(parent.childNodes, block)
            return [parent, index + (after ? 1 : 0)]
        }
        const textLine = state.multiRoot && first === last &&
            firstLine.wholeBlock
        const start = state.keyOnly
            ? lineTextStart(firstLine)
            : textLine
                ? lineContentStart(firstLine)
                : firstLine.wholeBlock
                    ? boundary(firstLine.block, false)
                    : lineWiseStart(firstLine)
        const end = state.keyOnly
            ? lineTextEnd(lastLine)
            : textLine
                ? lineContentEnd(lastLine)
                : lastLine.wholeBlock
                    ? boundary(lastLine.block, true)
                    : lineWiseEnd(lastLine)
        const inside = (node: Node) =>
            node === state.root || state.root.contains(node)
        if (start[0] && end[0] &&
            inside(start[0]) && inside(end[0])) {
            const backward =
                state.lineSelection.head < state.lineSelection.anchor ||
                (state.lineSelection.head === state.lineSelection.anchor &&
                    state.lineSelection.reversed)
            if (backward)
                selection.setBaseAndExtent(end[0], end[1], start[0], start[1])
            else
                selection.setBaseAndExtent(start[0], start[1], end[0], end[1])
            revealCaret(host)
            return
        }
    }
    const anchorOffset = model.offset(model.anchor)
    const headOffset = model.offset(model.head)
    const collapsed = anchorOffset === headOffset
    const anchor = collapsed || anchorOffset < headOffset
        ? domPoint(state, lines, model.anchor)
        : domPointBefore(state, lines, model.anchor)
    const head = collapsed || headOffset < anchorOffset
        ? domPoint(state, lines, model.head)
        : domPointBefore(state, lines, model.head)
    if (!anchor || !head) return
    selection.setBaseAndExtent(anchor[0], anchor[1], head[0], head[1])
    revealCaret(host)
}

export function selection(
    state: RichState,
    mutate: (model: LineEditor) => boolean,
): boolean {
    const model = readModel(state)
    if (!model) return false
    if (!mutate(model)) return false
    syncLineSelection(state, model)
    render(state, model)
    return true
}
