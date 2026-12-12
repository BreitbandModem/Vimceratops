/**
 * The editing-surface contract: the single seam between the engine and the
 * substrate it edits - a flat input value, a contenteditable block model, or
 * an editor API. Offsets are UTF-16 code units everywhere, matching
 * `selectionStart`, `text.ts` and the rest of the engine.
 *
 * A snapshot is lazy by construction: the caret's block is materialised
 * eagerly (the O(block) hot path), while the whole-document projections
 * memoise on first access. The engine reads those only for cross-block
 * semantics such as search and bracket/quote matching.
 */

export type Offset = number // UTF-16 code unit, 0..text.length

export interface EditingSurface {
    readonly id: string
    readonly capabilities: SurfaceCapabilities

    /** One immutable read per command. Cheap by construction: only the
     * caret's block is materialised eagerly; everything else memoises. */
    snapshot(): Snapshot

    /** One engine edit, applied through the profile's best channel,
     * undo-grouped, with the selection from plan.select. */
    apply(plan: EditPlan, expect?: number): ApplyResult

    setSelection(anchor: Offset, head?: Offset): boolean
    /** Cheap block-local caret write for engines that already hold
     * block-local coordinates. `block` is a `caretBlock.id` from this
     * surface's snapshot and is opaque to the engine: only this surface
     * interprets it.
     *
     * This exists for C2: the DOM hot path must never pay a whole-editor
     * TreeWalker pass for a block-local move. Substrates whose offsets are
     * already global implement it as a `setSelection` delegation. */
    setCaretInBlock?(block: BlockRef, offset: number): boolean
    focus(): void
    reveal(offset: Offset): void
    undo(): boolean
    redo(): boolean
    /** One undo unit across several applies (3p; dot-repeat later). */
    transaction<T>(label: string, fn: () => T): T
    /** Native-key escape hatch: the page's own handler must apply it. */
    nativeKey?(spec: KeySpec): boolean
}

export interface Snapshot {
    readonly version: number
    readonly selection: { anchor: Offset; head: Offset } // direction kept
    /** The caret's block - the O(block) hot path. Pre-materialised. */
    readonly caretBlock: BlockView
    /** Whole-document plain text. Memoised; the engine reads it only for
     * cross-block semantics (search, matching %, quote/paren objects).
     * Substrates define their own whole-editor text: flat and model surfaces
     * report the value/session string; the DOM surface reports `editorText`'s
     * concatenation, which ends with one block separator per trailing block.
     * Helpers that split into lines must tolerate the DOM form. */
    text(): string
    /** Logical line spans over text(). Memoised. Hard breaks are \n. */
    lines(): LineSpan[]
    /** Structural units; may span multiple roots (Notion). Required method;
     * drivers report no structural semantics by returning [] when
     * capabilities.units is false. */
    units(): UnitSpan[]
}

/** An opaque, snapshot-stable block identity the driver defines: for flat
 * and model substrates a line start or equivalent token, for the DOM the
 * block element. The engine never inspects it; it only passes it back to the
 * same surface's `setCaretInBlock`. */
export type BlockRef = unknown

export interface BlockView {
    readonly id: BlockRef // driver-defined; opaque to the engine
    readonly text: string // block-local, hard breaks as \n
    readonly caret: Offset // caret offset within the block text
    readonly from: Offset // block extent over the whole-editor text()
    readonly to: Offset
}

export interface LineSpan {
    from: Offset
    to: Offset
    next: Offset
}

export interface UnitSpan {
    from: Offset
    to: Offset
    kind: "block" | "item"
}

export interface EditPlan {
    from: Offset
    to: Offset
    text: string
    select?: { anchor: Offset; head?: Offset } // in the *new* text; validated, out-of-range rejected
    kind?: "replace" | "linewise" | "block" // channel hint, never semantics
    label?: string // "d2w" - undo group, diagnostics
}

export type ApplyResult =
    | { applied: true; version: number; settled?: Promise<void> }
    | { applied: false; reason: "stale" | "unsupported" | "rejected" }

/** The failure arm of ApplyResult, named for test probes and drivers. */
export type ApplyFailureReason = "stale" | "unsupported" | "rejected"

/** One native key to hand to the page's own handler. A deliberately small
 * subset of `dom.ts`'s `SyntheticKey`: only what a key recipe needs. */
export interface KeySpec {
    key: string
    code?: string
    keyCode?: number
    ctrlKey?: boolean
    altKey?: boolean
    shiftKey?: boolean
    metaKey?: boolean
    keypress?: boolean
}

export interface SurfaceCapabilities {
    substrate: "flat" | "dom" | "model"
    /** Model drivers maintain a version from the editor's change signal;
     * flat/dom are always fresh, as today. */
    freshness: "always" | "versioned"
    /** Identity was proven by a first-use probe; re-probed on re-render. */
    identity: "none" | "probed"
    /** The visible DOM text is a partial window (Ace textarea, Docs mirror):
     * offsets are still whole-document, the DOM is not. */
    windowed: boolean
    /** Who owns undo. */
    history: "editor" | "execCommand" | "keys" | "none"
    /** Direction-representable selection (visual swap needs it). */
    selectionDirection: boolean
    units: boolean
    /** Soft-wrapped rendering; logical lines are still lines(). */
    wrapping: boolean
    /** Where insert mode and nativeKey land. */
    nativeInput: "element" | "hidden" | "none"
}
