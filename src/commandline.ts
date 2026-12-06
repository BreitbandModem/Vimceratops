/** A small in-page commandline for search prompts. */

let root: HTMLDivElement | null = null
let input: HTMLInputElement | null = null
let submit: ((value: string) => void) | null = null
let cancel: (() => void) | null = null

function ensure(): void {
    if (root?.isConnected) return
    if (!document.documentElement) return
    root = document.createElement("div")
    root.id = "vimceratops-commandline"
    root.style.cssText = [
        "position:fixed",
        "left:50%",
        "bottom:28px",
        "transform:translateX(-50%)",
        "z-index:2147483647",
        "display:none",
        "align-items:center",
        "gap:8px",
        "padding:8px 12px",
        "border-radius:6px",
        "background:#1b1b1b",
        "color:#eee",
        "box-shadow:0 4px 18px rgba(0,0,0,.45)",
        "font:600 14px/1.4 ui-monospace,monospace",
    ].join(";")

    const prompt = document.createElement("span")
    prompt.id = "vimceratops-commandline-prompt"
    prompt.textContent = "/"

    input = document.createElement("input")
    input.type = "text"
    input.spellcheck = false
    input.autocomplete = "off"
    input.style.cssText = [
        "width:min(60ch,60vw)",
        "border:0",
        "outline:0",
        "background:transparent",
        "color:#fff",
        "font:inherit",
        "padding:0",
    ].join(";")
    input.addEventListener("keydown", event => {
        event.stopPropagation()
        if (event.key === "Enter") {
            event.preventDefault()
            const value = input?.value ?? ""
            const done = submit
            close()
            done?.(value)
        } else if (event.key === "Escape") {
            event.preventDefault()
            const dismissed = cancel
            close()
            dismissed?.()
        }
    })

    root.append(prompt, input)
    document.documentElement.appendChild(root)
}

function close(): void {
    if (root) root.style.display = "none"
    submit = null
    cancel = null
}

export function openCommandline(
    prompt: string,
    onSubmit: (value: string) => void,
    onCancel?: () => void,
): void {
    ensure()
    if (!root || !input) return
    const promptElement = root.querySelector<HTMLElement>(
        "#vimceratops-commandline-prompt",
    )
    if (promptElement) promptElement.textContent = prompt
    input.value = ""
    root.style.display = "flex"
    submit = onSubmit
    cancel = onCancel ?? null
    input.focus()
}

export function isCommandlineElement(target: EventTarget | null): boolean {
    return !!(target as Element | null)?.closest?.(
        "#vimceratops-commandline",
    )
}
