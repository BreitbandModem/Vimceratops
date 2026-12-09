/** Host-action orchestration: suspend, run, restore. */

import { runHostAction } from "../src/host_action"
import { textarea } from "./test_helpers"
import {
    LineSelection,
    lineSelections,
    lineSelectionFor,
    restoreLineSelection,
    snapshotLineSelection,
} from "../src/vim/visual"

beforeEach(() => {
    document.body.innerHTML = ""
})

test("restores the selection and mode after a host action", async () => {
    const editor = textarea("alpha beta", 8, 2, "backward")

    const setSuspended = jest.fn()
    const setMode = jest.fn()

    await runHostAction({
        editor,
        mode: "visual",
        run: async () => {
            // Tridactyl focuses its target and the browser drops the source
            // selection while the action is active.
            editor.setSelectionRange(0, 0)
        },
        setSuspended,
        setMode,
    })

    expect(setSuspended.mock.calls).toEqual([[true], [false]])
    expect(setMode).toHaveBeenCalledWith("visual")
    expect(editor.selectionStart).toBe(2)
    expect(editor.selectionEnd).toBe(8)
    expect(editor.selectionDirection).toBe("backward")
})

test("restores the selection when the action declines to run", async () => {
    const editor = textarea("alpha", 1, 4)

    const setSuspended = jest.fn()
    await runHostAction({
        editor,
        mode: "visual",
        run: async () => undefined,
        setSuspended,
        setMode: jest.fn(),
    })

    expect(setSuspended.mock.calls).toEqual([[true], [false]])
    expect(editor.selectionStart).toBe(1)
    expect(editor.selectionEnd).toBe(4)
})

test("restores and clears suspension when the action throws", async () => {
    const editor = textarea("alpha", 1, 4)
    const setSuspended = jest.fn()
    const setMode = jest.fn()

    await expect(
        runHostAction({
            editor,
            mode: "visual",
            run: async () => {
                editor.setSelectionRange(0, 0)
                throw new Error("host failed")
            },
            setSuspended,
            setMode,
        }),
    ).rejects.toThrow("host failed")

    expect(setSuspended.mock.calls).toEqual([[true], [false]])
    expect(setMode).toHaveBeenCalledWith("visual")
    expect(editor.selectionStart).toBe(1)
    expect(editor.selectionEnd).toBe(4)
})

test("does not restore into an editor that was replaced", async () => {
    const editor = textarea("alpha", 1, 4)

    const setMode = jest.fn()
    const onEditorLost = jest.fn()
    await runHostAction({
        editor,
        mode: "visual",
        run: async () => {
            editor.remove()
        },
        setSuspended: jest.fn(),
        setMode,
        onEditorLost,
    })

    expect(setMode).not.toHaveBeenCalled()
    expect(onEditorLost).toHaveBeenCalledTimes(1)
})

test("snapshots and restores the internal visual-line state", () => {
    const editor = textarea("one\ntwo\nthree")
    const seeded: LineSelection = { anchor: 1, focus: 2 }
    lineSelections.set(editor, seeded)
    const snapshot = snapshotLineSelection(editor)
    expect(snapshot).toMatchObject({ anchor: 1, focus: 2 })

    lineSelections.set(editor, { anchor: 0, focus: 0 })
    expect(restoreLineSelection(editor, snapshot)).toBe(true)
    expect(lineSelectionFor(editor)).toMatchObject({ anchor: 1, focus: 2 })
})
