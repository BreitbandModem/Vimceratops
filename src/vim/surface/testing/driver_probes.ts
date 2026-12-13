/** Test-only instrumentation for the concrete drivers. These probes read
 * the driver's private state through a cast; they deliberately live outside
 * the production driver files so the shipped types expose no test hooks.
 */
import { Offset } from "../contract"
import type { DomSurface } from "../drivers/dom"
import type { FlatSurface } from "../drivers/flat"

interface ComputeCounts {
    text: number
    lines: number
    units: number
}

/** Test-only instrumentation for FlatSurface, shaped like FakeSurfaceProbe.
 * Failure injection and async settle are deliberately absent: this driver
 * cannot honestly simulate them. */
export class FlatSurfaceProbe {
    constructor(private readonly surface: FlatSurface) {}

    version(): number {
        return this.state().versionValue
    }

    undoSteps(): number {
        // The browser owns the flat undo stack; the surface keeps no ledger.
        return 0
    }

    /** Replace the value without an EditPlan, as a page mutation would. The
     * version bumps, invalidating outstanding snapshots. */
    externalMutate(text: string): void {
        const state = this.state()
        state.element.value = text
        state.versionValue++
    }


    focused(): boolean {
        return this.state().focusedValue
    }

    reveals(): Offset[] {
        return [...this.state().revealLog]
    }

    applyLabels(): string[] {
        return [...this.state().applyLabelLog]
    }

    computeCounts(): ComputeCounts {
        return { ...this.state().computeCounts }
    }

    private state(): FlatSurfaceState {
        return this.surface as unknown as FlatSurfaceState
    }
}

/** The private shape FlatSurfaceProbe reads. Kept next to the probe so the
 * surface itself exposes no test hooks on its public type. */
interface FlatSurfaceState {
    element: HTMLInputElement | HTMLTextAreaElement
    versionValue: number
    focusedValue: boolean
    revealLog: Offset[]
    applyLabelLog: string[]
    computeCounts: ComputeCounts
}

/** Test-only instrumentation for DomSurface, shaped like the other probes.
 * The driver owns no undo ledger, so `undoSteps` stays zero; apply labels are
 * recorded for the write conformance's label check. */
export class DomSurfaceProbe {
    constructor(private readonly surface: DomSurface) {}

    version(): number {
        return this.state().versionValue
    }

    undoSteps(): number {
        return 0
    }

    /** Replace the editable content directly, as a page mutation would, and
     * leave the caret at the new content's start. Snapshots taken earlier
     * keep their captured text and caret. */
    externalMutate(text: string): void {
        const state = this.state()
        const doc = state.element.ownerDocument
        const block = doc.createElement("p")
        block.textContent = text
        state.element.replaceChildren(block)
        state.versionValue++
        const range = doc.createRange()
        range.setStart(block, 0)
        range.collapse(true)
        const selection = doc.getSelection()
        if (!selection) return
        selection.removeAllRanges()
        selection.addRange(range)
    }


    focused(): boolean {
        return this.state().focusedValue
    }

    reveals(): Offset[] {
        return [...this.state().revealLog]
    }

    applyLabels(): string[] {
        return [...this.state().applyLabelLog]
    }

    computeCounts(): ComputeCounts {
        return { ...this.state().computeCounts }
    }

    private state(): DomSurfaceState {
        return this.surface as unknown as DomSurfaceState
    }
}

/** The private shape DomSurfaceProbe reads. Kept next to the probe so the
 * surface itself exposes no test hooks on its public type. */
interface DomSurfaceState {
    element: HTMLElement
    versionValue: number
    focusedValue: boolean
    revealLog: Offset[]
    applyLabelLog: string[]
    computeCounts: ComputeCounts
}
