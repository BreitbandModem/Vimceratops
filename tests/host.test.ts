/** Guest transport for the optional Tridactyl host interface. */

import {
    PING_TIMEOUT_MS,
    TRIDACTYL_IDS,
    fetchHostBindings,
    hostHintUsableHere,
    pingHost,
    releaseToHost,
    requestHostHint,
    requestHostRunBinding,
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

test("fetch bindings returns only known string keys per context", async () => {
    sendMessage.mockResolvedValue({
        ok: true,
        bindings: {
            normal: ["f", "gs", 3],
            visual: ["f"],
            visualline: [],
        },
    })
    await expect(
        fetchHostBindings(["normal", "visual", "visualline"]),
    ).resolves.toEqual({
        normal: ["f", "gs"],
        visual: ["f"],
        visualline: [],
    })
    expect(sendMessage.mock.calls[0][1]).toMatchObject({
        command: "bindings",
        args: ["normal", "visual", "visualline"],
    })
})

test("fetch bindings is empty when the host is missing or unpatched", async () => {
    sendMessage.mockRejectedValue(new Error("not installed"))
    await expect(fetchHostBindings(["normal"])).resolves.toEqual({})

    resetHostCache()
    sendMessage.mockResolvedValue({ ok: false, error: "unknown command" })
    await expect(fetchHostBindings(["normal"])).resolves.toEqual({})
})

test("runbinding forwards context and key and reports handled", async () => {
    sendMessage.mockResolvedValue({ ok: true, handled: true })
    await expect(requestHostRunBinding("visual", "f")).resolves.toEqual({
        handled: true,
    })
    expect(sendMessage.mock.calls[0][1]).toMatchObject({
        command: "runbinding",
        args: ["visual", "f"],
    })

    sendMessage.mockResolvedValue({ ok: true, handled: false })
    await expect(requestHostRunBinding("visual", "g")).resolves.toEqual({
        handled: false,
    })

    sendMessage.mockResolvedValue({ ok: false, error: "no content script" })
    await expect(requestHostRunBinding("visual", "f")).resolves.toEqual({
        handled: false,
    })
})

test("hint sends the safe args and falls back on an old host", async () => {
    sendMessage
        .mockResolvedValueOnce({ ok: false, error: "hint takes no arguments" })
        .mockResolvedValueOnce({ ok: true, status: "cancelled" })

    await expect(
        requestHostHint(["-J", "-c", ".toolbar"]),
    ).resolves.toEqual({ status: "cancelled" })

    expect(sendMessage).toHaveBeenCalledTimes(2)
    expect(sendMessage.mock.calls[0][1]).toMatchObject({
        command: "hint",
        args: ["-J", "-c", ".toolbar"],
    })
    expect(sendMessage.mock.calls[1][1]).toMatchObject({
        command: "hint",
        args: [],
    })
})

test("hint reports unavailable when both the args and fallback fail", async () => {
    sendMessage
        .mockResolvedValueOnce({ ok: false, error: "bad selector" })
        .mockResolvedValueOnce({ ok: false, error: "no hint targets" })

    await expect(requestHostHint(["-c", ".missing"])).resolves.toEqual({
        status: "unavailable",
        error: "no hint targets",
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
