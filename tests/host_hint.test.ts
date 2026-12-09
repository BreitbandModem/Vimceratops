/** Host-hint orchestration: suspend, hint, restore. */

jest.mock("../src/host", () => ({
    pingHost: jest.fn(),
    requestHostHint: jest.fn(),
}))

import { pingHost, requestHostHint } from "../src/host"
import { runHostHint } from "../src/host_hint"
import { textarea } from "./test_helpers"
import {
    LineSelection,
    lineSelections,
    lineSelectionFor,
    restoreLineSelection,
    snapshotLineSelection,
} from "../src/vim/visual"

const ping = jest.mocked(pingHost)
const hint = jest.mocked(requestHostHint)

beforeEach(() => {
    ping.mockReset()
    hint.mockReset()
    document.body.innerHTML = ""
})

test("restores the selection and mode after a cancelled hint", async () => {
    const editor = textarea("alpha beta", 8, 2, "backward")
    hint.mockImplementation(async () => {
        // Tridactyl focuses its target and the browser drops the source
        // selection while hint mode is active.
        editor.setSelectionRange(0, 0)
        return { status: "cancelled" }
    })
    ping.mockResolvedValue(true)

    const setSuspended = jest.fn()
    const setMode = jest.fn()
    const onUnavailable = jest.fn()

    await runHostHint({
        editor,
        mode: "visual",
        setSuspended,
        setMode,
        onUnavailable,
    })

    expect(ping).toHaveBeenCalled()
    expect(hint).toHaveBeenCalled()
    expect(onUnavailable).not.toHaveBeenCalled()
    expect(setSuspended.mock.calls).toEqual([[true], [false]])
    expect(setMode).toHaveBeenCalledWith("visual")
    expect(editor.selectionStart).toBe(2)
    expect(editor.selectionEnd).toBe(8)
    expect(editor.selectionDirection).toBe("backward")
})

test("restores the selection when the host is unavailable", async () => {
    const editor = textarea("alpha", 1, 4)
    ping.mockResolvedValue(false)

    const onUnavailable = jest.fn()
    const setSuspended = jest.fn()
    await runHostHint({
        editor,
        mode: "visual",
        setSuspended,
        setMode: jest.fn(),
        onUnavailable,
    })

    expect(onUnavailable).toHaveBeenCalled()
    expect(hint).not.toHaveBeenCalled()
    expect(setSuspended.mock.calls).toEqual([[true], [false]])
    expect(editor.selectionStart).toBe(1)
    expect(editor.selectionEnd).toBe(4)
})

test("does not restore into an editor that was replaced", async () => {
    const editor = textarea("alpha", 1, 4)
    ping.mockImplementation(async () => {
        editor.remove()
        return true
    })
    hint.mockResolvedValue({ status: "cancelled" })

    const setMode = jest.fn()
    await runHostHint({
        editor,
        mode: "visual",
        setSuspended: jest.fn(),
        setMode,
        onUnavailable: jest.fn(),
    })

    expect(setMode).not.toHaveBeenCalled()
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
