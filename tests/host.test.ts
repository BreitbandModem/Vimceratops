/** Guest transport for the optional Tridactyl host interface. */

import {
    PING_TIMEOUT_MS,
    TRIDACTYL_IDS,
    hostHintUsableHere,
    pingHost,
    releaseToHost,
    requestHostHint,
    resetHostCache,
    sendHostRequest,
} from "../src/host"

const sendMessage = jest.fn()

function installBrowser(): void {
    ;(globalThis as any).browser = { runtime: { sendMessage } }
}

beforeEach(() => {
    installBrowser()
    sendMessage.mockReset()
    resetHostCache()
    document.body.innerHTML = ""
})

afterEach(() => {
    delete (globalThis as any).browser
})

test("tries the known Tridactyl IDs and caches the one that answers", async () => {
    sendMessage
        .mockRejectedValueOnce(new Error("not installed"))
        .mockRejectedValueOnce(new Error("not installed"))
        .mockRejectedValueOnce(new Error("not installed"))
        .mockResolvedValue({ ok: true })

    await expect(sendHostRequest("ping")).resolves.toEqual({ ok: true })
    expect(sendMessage.mock.calls.map(call => call[0])).toEqual([
        TRIDACTYL_IDS[0],
        TRIDACTYL_IDS[1],
        TRIDACTYL_IDS[2],
        TRIDACTYL_IDS[3],
    ])

    sendMessage.mockClear()
    await sendHostRequest("ping")
    expect(sendMessage).toHaveBeenCalledTimes(1)
    expect(sendMessage.mock.calls[0][0]).toBe(TRIDACTYL_IDS[3])
})

test("ping validates the API and capabilities", async () => {
    sendMessage.mockResolvedValue({
        ok: true,
        api: "tridactyl",
        version: 1,
        commands: ["mode", "unfocus", "hint"],
    })
    await expect(pingHost()).resolves.toBe(true)

    resetHostCache()
    sendMessage.mockResolvedValue({
        ok: true,
        api: "tridactyl",
        version: 1,
        commands: ["mode"],
    })
    await expect(pingHost()).resolves.toBe(false)
})

test("a ping timeout does not block the editor", async () => {
    sendMessage.mockImplementation(() => new Promise(() => undefined))
    await expect(pingHost(5)).resolves.toBe(false)
})

test("hint reports selected, cancelled and unavailable", async () => {
    sendMessage.mockResolvedValue({
        ok: true,
        status: "selected",
        target: { tag: "A", id: "", href: "https://example.com/" },
    })
    await expect(requestHostHint()).resolves.toEqual({
        status: "selected",
        target: { tag: "A", id: "", href: "https://example.com/" },
    })

    sendMessage.mockResolvedValue({ ok: true, status: "cancelled" })
    await expect(requestHostHint()).resolves.toEqual({ status: "cancelled" })

    sendMessage.mockResolvedValue({ ok: false, error: "superignored" })
    await expect(requestHostHint()).resolves.toEqual({
        status: "unavailable",
        error: "superignored",
    })

    sendMessage.mockResolvedValue({ ok: true, status: "unavailable" })
    await expect(requestHostHint()).resolves.toEqual({
        status: "unavailable",
        error: "hint unavailable",
    })
})

test("release blurs the editor, then calls unfocus and mode normal", async () => {
    document.body.innerHTML = '<textarea id="editor"></textarea>'
    const editor = document.getElementById("editor") as HTMLTextAreaElement
    editor.focus()
    const blur = jest.spyOn(editor, "blur")

    sendMessage
        .mockResolvedValueOnce({ ok: true, mode: "normal", editable: false })
        .mockResolvedValueOnce({ ok: true, mode: "normal", editable: false })

    await releaseToHost(editor)

    expect(blur).toHaveBeenCalled()
    expect(sendMessage).toHaveBeenCalledTimes(2)
    expect(sendMessage.mock.calls[0][1]).toMatchObject({
        api: "tridactyl",
        version: 1,
        command: "unfocus",
        args: [],
    })
    expect(sendMessage.mock.calls[1][1]).toMatchObject({
        command: "mode",
        args: ["normal"],
    })
})

test("release stops when the host is absent", async () => {
    document.body.innerHTML = '<textarea id="editor"></textarea>'
    const editor = document.getElementById("editor") as HTMLTextAreaElement
    sendMessage.mockRejectedValue(new Error("not installed"))
    await releaseToHost(editor)
    expect(sendMessage).toHaveBeenCalledTimes(TRIDACTYL_IDS.length)
})

test("host hints are available in the top frame", () => {
    expect(window.top).toBe(window)
    expect(hostHintUsableHere()).toBe(true)
})

test("the ping timeout is short enough for a failed f press", () => {
    expect(PING_TIMEOUT_MS).toBeLessThanOrEqual(1000)
})
