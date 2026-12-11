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

test("stands down when the action focuses another editable", async () => {
    const editor = textarea("alpha beta", 2, 8)
    document.body.insertAdjacentHTML(
        "beforeend",
        '<div id="modal"><input id="url"></div>',
    )
    const input = document.getElementById("url") as HTMLInputElement
    const setMode = jest.fn()
    const onPageTookOver = jest.fn()

    await runHostAction({
        editor,
        mode: "visual",
        run: async () => {
            input.focus()
            // Prove the source selection is not restored: restore would set
            // the saved range again.
            editor.setSelectionRange(0, 0)
        },
        setSuspended: jest.fn(),
        setMode,
        onPageTookOver,
        onEditorLost: jest.fn(),
    })

    expect(onPageTookOver).toHaveBeenCalledTimes(1)
    expect(setMode).not.toHaveBeenCalled()
    expect(document.activeElement).toBe(input)
    expect(editor.selectionStart).toBe(0)
})

test("stands down when focus lands inside an existing dialog", async () => {
    const editor = textarea("alpha beta", 2, 8)
    document.body.insertAdjacentHTML(
        "beforeend",
        '<div role="dialog" aria-modal="false"><button id="save">Save</button></div>',
    )
    const save = document.getElementById("save") as HTMLButtonElement
    const onPageTookOver = jest.fn()

    await runHostAction({
        editor,
        mode: "visual",
        run: async () => save.focus(),
        setSuspended: jest.fn(),
        setMode: jest.fn(),
        onPageTookOver,
        onEditorLost: jest.fn(),
    })

    expect(onPageTookOver).toHaveBeenCalledTimes(1)
    expect(document.activeElement).toBe(save)
})

test("stands down when the action opens a dialog without taking focus", async () => {
    const editor = textarea("alpha beta", 2, 8)
    const onPageTookOver = jest.fn()

    await runHostAction({
        editor,
        mode: "visual",
        run: async () => {
            const dialog = document.createElement("div")
            dialog.setAttribute("role", "dialog")
            dialog.textContent = "Add link"
            document.body.appendChild(dialog)
        },
        setSuspended: jest.fn(),
        setMode: jest.fn(),
        onPageTookOver,
        onEditorLost: jest.fn(),
    })

    expect(onPageTookOver).toHaveBeenCalledTimes(1)
})

test("stands down when a pre-rendered dialog becomes visible", async () => {
    const editor = textarea("alpha beta", 2, 8)
    const dialog = document.createElement("div")
    dialog.setAttribute("role", "dialog")
    dialog.hidden = true
    document.body.appendChild(dialog)
    const onPageTookOver = jest.fn()

    await runHostAction({
        editor,
        mode: "visual",
        run: async () => {
            dialog.hidden = false
        },
        setSuspended: jest.fn(),
        setMode: jest.fn(),
        onPageTookOver,
        onEditorLost: jest.fn(),
    })

    expect(onPageTookOver).toHaveBeenCalledTimes(1)
})

test("restores when focus moves to ordinary page chrome", async () => {
    const editor = textarea("alpha beta", 2, 8)
    document.body.insertAdjacentHTML(
        "beforeend",
        '<button id="bold">Bold</button>',
    )
    const bold = document.getElementById("bold") as HTMLButtonElement
    const setMode = jest.fn()
    const onPageTookOver = jest.fn()

    await runHostAction({
        editor,
        mode: "visual",
        run: async () => {
            bold.focus()
            editor.setSelectionRange(0, 0)
        },
        setSuspended: jest.fn(),
        setMode,
        onPageTookOver,
        onEditorLost: jest.fn(),
    })

    expect(onPageTookOver).not.toHaveBeenCalled()
    expect(setMode).toHaveBeenCalledWith("visual")
    expect(document.activeElement).toBe(editor)
    expect(editor.selectionStart).toBe(2)
    expect(editor.selectionEnd).toBe(8)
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
