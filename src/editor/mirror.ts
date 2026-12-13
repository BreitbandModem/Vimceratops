/**
 * The key-only mirror adapter: Docs' accessibility textarea.
 *
 * The visible field is a window around the page's real caret, so the whole
 * document cannot be read or written directly. In-window motions move the
 * mirror's caret with native arrow keys (the page owns the real caret);
 * out-of-window operations fall back to the site's semantic key recipe.
 * Edits prefer the site hooks and otherwise apply to the mirror through the
 * flat write channel, exactly as the old key-only command branches did.
 */
import {
    Capabilities,
    EditResult,
    EditorAdapter,
    Motion,
    Point,
    SelectionShape,
    TextObject,
} from "./contract"
import { FlatAdapter } from "./flat"
import { inputCaret, inputSelectionEnds } from "../vim/caret"
import { dispatchSyntheticKey } from "../vim/dom/keys"
import {
    backwardWordEndTarget,
    bracketPair,
    bracketTarget,
    changeWordTarget,
    firstNonBlank,
    lineBounds,
    lineMoveTarget,
    parenPair,
    quotePair,
    vimBigWordTarget,
    vimFindTarget,
    vimWordTarget,
    wordEndTarget,
    wordTextBounds,
} from "../vim/text"

import {
    dispatchSiteKey,
    siteDeleteLine,
    siteHistory,
    siteOpenLine,
    siteReplaceText,
} from "../vim/sites/policies"
import { SemanticKey, semanticKeyForMotion } from "../vim/sites/keys"

const OK: EditResult = { ok: true }
const REJECTED: EditResult = { ok: false, reason: "rejected" }
const UNSUPPORTED: EditResult = { ok: false, reason: "unsupported" }

/** Move a mirror input's real caret to a text-model offset. Ace keeps its
 * own selection behind a textarea that only mirrors the visible line, so
 * setting the textarea selection does nothing. Arrow keys do reach its
 * model; use one per character while the target stays on the mirrored
 * line. Off the line (or off the mirror), return false so the caller can
 * send the page's own semantic key. */
function moveMirrorTo(
    e: HTMLElement,
    input: HTMLInputElement | HTMLTextAreaElement,
    target: number,
): boolean {
    const caret = inputCaret(input)
    if (target === caret) return false
    const [lineStart, lineEnd] = lineBounds(input.value, caret)
    if (target < lineStart || target > lineEnd) return false
    const key = target > caret ? "ArrowRight" : "ArrowLeft"
    for (let steps = Math.abs(target - caret); steps > 0; steps--)
        dispatchSyntheticKey(e, key)
    return true
}

/** Extend a key-only mirror input's selection by one arrow per character.
 * Ace owns the real selection behind its textarea; Shift+Arrow moves it,
 * while setting the textarea selection directly does not. Off the mirrored
 * line, return false so the caller can keep its fallback. */
function moveMirrorSelectionTo(
    e: HTMLElement,
    input: HTMLInputElement | HTMLTextAreaElement,
    target: number,
): boolean {
    const { focus } = inputSelectionEnds(input)
    if (target === focus) return false
    const [lineStart, lineEnd] = lineBounds(input.value, focus)
    if (target < lineStart || target > lineEnd) return false
    const key = target > focus ? "ArrowRight" : "ArrowLeft"
    for (let steps = Math.abs(target - focus); steps > 0; steps--)
        dispatchSyntheticKey(e, { key, shiftKey: true })
    return true
}

function semanticFor(motion: Motion): SemanticKey | null {
    if (typeof motion === "object") return null
    switch (motion) {
        case "forward_char": return "forward_char"
        case "backward_char": return "backward_char"
        case "next_line": return "next_line"
        case "previous_line": return "previous_line"
        case "forward_word":
        case "big_word": return "forward_word"
        case "backward_word":
        case "backward_big_word": return "backward_word"
        case "word_end":
        case "big_word_end": return "forward_word_end"
        case "backward_word_end":
        case "backward_big_word_end": return "backward_word_end"
        default: return semanticKeyForMotion(motion)
    }
}

export class MirrorAdapter implements EditorAdapter {
    readonly id = "mirror"
    readonly kind = "mirror" as const
    readonly capabilities: Capabilities = {
        multiline: true,
        linewise: true,
        search: false,
        indent: false,
        softLine: false,
        history: "keys",
    }

    private readonly flat: FlatAdapter

    constructor(private readonly element: HTMLInputElement | HTMLTextAreaElement) {
        this.flat = new FlatAdapter(element)
    }

    // ----------------------------------------------------------- motions

    private native(motion: Motion): boolean {
        const semantic = semanticFor(motion)
        return semantic ? dispatchSiteKey(this.element, semantic) : false
    }

    private mirrorMove(
        motion: Motion,
        extend: boolean,
    ): boolean {
        const input = this.element
        const value = input.value
        const caret = inputCaret(input)
        let target: number | null = null
        if (typeof motion === "object") {
            target = vimFindTarget(
                value,
                caret,
                motion.find,
                motion.kind,
                motion.repeat,
            )
        } else {
            switch (motion) {
                case "forward_char":
                    target = Math.min(value.length, caret + 1)
                    break
                case "backward_char":
                    target = Math.max(0, caret - 1)
                    break
                case "forward_word":
                    target = vimWordTarget(value, caret, "forward")
                    break
                case "backward_word":
                    target = vimWordTarget(value, caret, "backward")
                    break
                case "big_word":
                    target = vimBigWordTarget(value, caret, "forward")
                    break
                case "backward_big_word":
                    target = vimBigWordTarget(value, caret, "backward")
                    break
                case "word_end":
                    target = wordEndTarget(value, caret, false)
                    break
                case "big_word_end":
                    target = wordEndTarget(value, caret, true)
                    break
                case "backward_word_end":
                    target = backwardWordEndTarget(value, caret, false)
                    break
                case "backward_big_word_end":
                    target = backwardWordEndTarget(value, caret, true)
                    break
                case "line_start":
                    target = lineBounds(value, caret)[0]
                    break
                case "line_first_nonblank": {
                    const [start, end] = lineBounds(value, caret)
                    target = firstNonBlank(value, start, end)
                    break
                }
                case "line_end":
                    target = lineBounds(value, caret)[1]
                    break
                case "matching_bracket":
                    target = bracketTarget(value, caret)
                    break
                default:
                    return this.native(motion)
            }
        }
        if (target === null) return false
        if (extend) {
            if (moveMirrorSelectionTo(this.element, input, target)) return true
        } else if (moveMirrorTo(this.element, input, target)) {
            return true
        }
        return this.native(motion)
    }

    move(motion: Motion, count: number, extend: boolean): boolean {
        const repeat = Math.max(1, count)
        let moved = false
        for (let index = 0; index < repeat; index++) {
            if (!this.mirrorMove(motion, extend)) break
            moved = true
        }
        return moved
    }

    selectObject(object: TextObject, around: boolean, change?: boolean): boolean {
        if (object === "paragraph") return false
        const input = this.element
        const value = input.value
        const caret = inputCaret(input)
        const start = input.selectionStart ?? caret
        const end = input.selectionEnd ?? caret
        const selected = start !== end
        let bounds: [number, number] | null = null
        if (object === "word" || object === "big_word") {
            if (change && object === "word") {
                const target = changeWordTarget(value, caret)
                bounds = target === caret ? null : [caret, target]
            } else {
                bounds = wordTextBounds(
                    value,
                    caret,
                    around,
                    object === "big_word",
                    selected,
                )
            }
        } else {
            const pair = object === "parens"
                ? parenPair(value, caret)
                : object === "brackets"
                    ? bracketPair(value, caret)
                    : object === "quotes"
                        ? quotePair(value, caret)
                        : object === "single_quotes"
                            ? quotePair(value, caret, "'")
                            : object === "backticks" ||
                                object === "code_span"
                                ? quotePair(value, caret, "`")
                                : null
            if (pair)
                bounds = around
                    ? [pair[0], pair[1] + 1]
                    : [pair[0] + 1, pair[1]]
        }
        if (!bounds) return false
        // The object may start at the caret (iw on a word start); only move
        // when it does not, because moveMirrorTo treats "already there" as a
        // failed move.
        if (bounds[0] !== inputCaret(input) &&
            !moveMirrorTo(this.element, input, bounds[0])) return false
        return moveMirrorSelectionTo(this.element, input, bounds[1])
    }

    selectLines(count: number, extend: boolean): boolean {
        return this.flat.selectLines(count, extend)
    }

    convertSelection(kind: "char" | "line"): boolean {
        return this.flat.convertSelection(kind)
    }

    swapSelectionEnds(): boolean {
        return this.flat.swapSelectionEnds()
    }

    collapseSelection(to: "start" | "end" | "focus"): boolean {
        return this.flat.collapseSelection(to)
    }

    saveSelection(): unknown {
        return this.flat.saveSelection()
    }

    restoreSelection(snapshot: unknown): boolean {
        return this.flat.restoreSelection(snapshot)
    }

    // ------------------------------------------------------------- edits

    async deleteSelection(linewise: boolean, keepCaret?: boolean): Promise<EditResult> {
        if (linewise) {
            const site = siteDeleteLine(this.element)
            if (site !== null) return (await site) ? OK : REJECTED
        }
        return this.flat.deleteSelection(linewise, keepCaret)
    }

    async replaceSelection(
        text: string,
        registerLinewise = false,
    ): Promise<EditResult> {
        const site = siteReplaceText(this.element, text)
        if (site !== null) return (await site) ? OK : REJECTED
        return this.flat.replaceSelection(text, registerLinewise)
    }

    replaceChar(char: string, count: number): Promise<EditResult> {
        return this.flat.replaceChar(char, count)
    }

    deleteChars(count: number): Promise<EditResult> {
        return this.flat.deleteChars(count)
    }

    deleteToLineEnd(): Promise<EditResult> {
        return this.flat.deleteToLineEnd()
    }

    async deleteLine(count: number): Promise<EditResult> {
        const site = siteDeleteLine(this.element)
        if (site !== null) return (await site) ? OK : REJECTED
        return this.flat.deleteLine(count)
    }

    clearLine(): Promise<EditResult> {
        return this.flat.clearLine()
    }

    async openLine(where: "above" | "below"): Promise<EditResult> {
        const site = siteOpenLine(this.element, where === "above")
        if (site !== null) return (await site) ? OK : REJECTED
        return this.flat.openLine(where)
    }

    put(text: string, linewise: boolean, after: boolean): Promise<EditResult> {
        return this.flat.put(text, linewise, after)
    }

    indent(_shift: 1 | -1, _linewise: boolean): Promise<EditResult> {
        return Promise.resolve(UNSUPPORTED)
    }

    async undo(): Promise<boolean> {
        const site = siteHistory(this.element, "undo")
        if (site !== null) return site
        return dispatchSiteKey(this.element, "undo")
    }

    async redo(): Promise<boolean> {
        const site = siteHistory(this.element, "redo")
        if (site !== null) return site
        return dispatchSiteKey(this.element, "redo")
    }

    // ------------------------------------------------------------ search

    search(_query: string, _direction: "forward" | "backward"): boolean {
        return false
    }

    searchWord(_direction: "forward" | "backward"): boolean {
        return false
    }

    // -------------------------------------------- read-only observations

    selectionText(): string | null {
        return this.flat.selectionText()
    }

    selectionShape(): SelectionShape {
        return this.flat.selectionShape()
    }

    caretLineText(): string {
        return this.flat.caretLineText()
    }

    // ---------------------------------------------------------- terminal

    focus(): void {
        this.flat.focus()
    }

    reveal(): void {
        this.flat.reveal()
    }
}
