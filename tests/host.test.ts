/** Guest transport for the optional Tridactyl keymap-only host interface. */

import {
    DISCOVERY_CONTEXTS,
    HOST_PROTOCOL_CONTEXT,
    HOST_TIMEOUT_MS,
    RELEASE_BINDING_KEY,
    TRIDACTYL_IDS,
    fetchHostBindings,
    hostUsableHere,
    releaseToHost,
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

    await expect(sendHostRequest("bindings", ["normal"])).resolves.toEqual({
        ok: true,
    })
    expect(sendMessage.mock.calls.map(call => call[0])).toEqual([
        TRIDACTYL_IDS[0],
        TRIDACTYL_IDS[1],
        TRIDACTYL_IDS[2],
        TRIDACTYL_IDS[3],
    ])

    sendMessage.mockClear()
    await sendHostRequest("bindings", ["normal"])
    expect(sendMessage).toHaveBeenCalledTimes(1)
    expect(sendMessage.mock.calls[0][0]).toBe(TRIDACTYL_IDS[3])
})

test("requests carry the API name and version", async () => {
    sendMessage.mockResolvedValue({ ok: true })
    await sendHostRequest("bindings", ["visual"])
    expect(sendMessage.mock.calls[0][1]).toEqual({
        api: "tridactyl",
        version: 1,
        command: "bindings",
        args: ["visual"],
    })
})

test("fetch bindings returns only known string keys per context", async () => {
    sendMessage.mockResolvedValue({
        ok: true,
        bindings: {
            normal: ["gs", 3],
            visual: ["f"],
            visualline: [],
        },
    })
    await expect(
        fetchHostBindings(["normal", "visual", "visualline"]),
    ).resolves.toEqual({
        normal: ["gs"],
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

test("release blurs the editor and runs the host release binding", async () => {
    document.body.innerHTML = '<textarea id="editor"></textarea>'
    const editor = document.getElementById("editor") as HTMLTextAreaElement
    editor.focus()
    const blur = jest.spyOn(editor, "blur")

    sendMessage.mockResolvedValue({ ok: true, handled: true })

    await releaseToHost(editor)

    expect(blur).toHaveBeenCalled()
    expect(sendMessage).toHaveBeenCalledTimes(1)
    expect(sendMessage.mock.calls[0][1]).toMatchObject({
        api: "tridactyl",
        version: 1,
        command: "runbinding",
        args: [HOST_PROTOCOL_CONTEXT, RELEASE_BINDING_KEY],
    })
})

test("release is best effort when the host is absent", async () => {
    document.body.innerHTML = '<textarea id="editor"></textarea>'
    const editor = document.getElementById("editor") as HTMLTextAreaElement
    sendMessage.mockRejectedValue(new Error("not installed"))
    await expect(releaseToHost(editor)).resolves.toBeUndefined()
    expect(sendMessage).toHaveBeenCalledTimes(TRIDACTYL_IDS.length)
})

test("the host protocol context is not part of discovery", () => {
    expect(DISCOVERY_CONTEXTS).not.toContain(HOST_PROTOCOL_CONTEXT)
    expect(DISCOVERY_CONTEXTS).toEqual(["normal", "visual", "visualline"])
})

test("host actions are available in the top frame", () => {
    expect(window.top).toBe(window)
    expect(hostUsableHere()).toBe(true)
})

test("the host timeout is short enough for a failed key press", () => {
    expect(HOST_TIMEOUT_MS).toBeLessThanOrEqual(1000)
})
