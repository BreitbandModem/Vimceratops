/** Keyboard-event normalisation for the guest.
 *
 * Tridactyl's keyseq is a general parser with config inheritance and its own
 * MinimalKey class. The editor engine only needs a small key value: the key
 * name, modifiers/repeat flags and a printable test. Everything here is
 * deliberately self-contained so the guest does not depend on Tridactyl.
 */

export interface Key {
    key: string
    keyup?: boolean
    repeat?: boolean
    ctrlKey?: boolean
    altKey?: boolean
    shiftKey?: boolean
    metaKey?: boolean
    isPrintable(): boolean
}

/** The engine's modes.ts still names its key type MinimalKey. A tiny class
 * keeps the extracted unit tests and map construction familiar. */
export class MinimalKey implements Key {
    key: string
    keyup: boolean
    repeat: boolean
    ctrlKey: boolean
    altKey: boolean
    shiftKey: boolean
    metaKey: boolean

    constructor(key: string, options: Partial<Key> = {}) {
        this.key = key
        this.keyup = !!options.keyup
        this.repeat = !!options.repeat
        this.ctrlKey = !!options.ctrlKey
        this.altKey = !!options.altKey
        this.shiftKey = !!options.shiftKey
        this.metaKey = !!options.metaKey
    }

    isPrintable(): boolean {
        return isPrintableKey(this)
    }
}

const MODIFIER_KEYS = new Set([
    "Shift",
    "Control",
    "Alt",
    "Meta",
    "AltGraph",
    "OS",
])

/** Keys whose names are not single printable characters. */
const NAMED_KEYS = new Set([
    "Escape",
    "Backspace",
    "Delete",
    "Enter",
    "Tab",
    "Insert",
    "ArrowLeft",
    "ArrowRight",
    "ArrowUp",
    "ArrowDown",
    "Home",
    "End",
    "PageUp",
    "PageDown",
])

export function isModifierKey(key: string): boolean {
    return MODIFIER_KEYS.has(key)
}

export function isPrintableKey(key: Key): boolean {
    return (
        key.key.length === 1 &&
        !key.ctrlKey &&
        !key.altKey &&
        !key.metaKey
    )
}

export function keyFromEvent(event: KeyboardEvent): Key {
    // Firefox has historically emitted "Spacebar".
    const name = event.key === "Spacebar" ? " " : event.key
    const key: Key = {
        key: name,
        keyup: event.type === "keyup",
        repeat: event.repeat,
        ctrlKey: event.ctrlKey,
        altKey: event.altKey,
        shiftKey: event.shiftKey,
        metaKey: event.metaKey,
        isPrintable: () => isPrintableKey(key),
    }
    return key
}

/** The canonical token for a key in a map sequence.
 *
 * Named keys are plain names ("Escape", "ArrowLeft"); printable keys are the
 * character itself; ctrl/shift combinations are bracketed ("<C-u>",
 * "<C-[>", "<S-Tab>"). This is the subset of Tridactyl's mapstr syntax the
 * editor keymaps use. */
export function tokenFor(key: Key): string {
    if (key.ctrlKey && key.key.length === 1) {
        return `<C-${key.key}>`
    }
    if (key.ctrlKey && NAMED_KEYS.has(key.key)) {
        return `<C-${key.key}>`
    }
    if (NAMED_KEYS.has(key.key)) {
        if (key.shiftKey) return `<S-${key.key}>`
        return key.key
    }
    if (key.key === " ") return " "
    return key.key
}

function bracketToken(expression: string): string {
    const parts = expression.split("-")
    let key = parts.pop() ?? ""
    const modifiers = parts.map(modifier => modifier.toUpperCase()).sort()

    if (key === "Space") key = " "
    else if (key === "Esc") key = "Escape"
    else if (key === "CR") key = "Enter"
    else if (key === "lt") key = "<"
    else if (key === "gt") key = ">"
    else if (key === "Bslash") key = "\\"

    if (modifiers.length === 0) return key
    return `<${modifiers.join("-")}-${key}>`
}

/** Turn a keymap string such as "gg", "<C-u>" or "i\"" into tokens. */
export function tokenizeMapKey(mapstr: string): string[] {
    const tokens: string[] = []
    let index = 0
    while (index < mapstr.length) {
        if (mapstr[index] === "<") {
            const end = mapstr.indexOf(">", index + 1)
            if (end > index) {
                tokens.push(bracketToken(mapstr.slice(index + 1, end)))
                index = end + 1
                continue
            }
        }
        tokens.push(mapstr[index])
        index += 1
    }
    return tokens
}

const KEY_ALIASES: Record<string, string> = {
    esc: "Escape",
    cr: "Enter",
    space: " ",
    spacebar: " ",
}

/** Normalise one key as written in settings: a named key with or without
 * brackets ("Escape", "<Escape>"), a printable character ("j"), or a chord
 * ("<C-c>"). Returns null for empty values and multi-key sequences. */
export function normaliseKeyToken(value: string): string | null {
    const raw = value || ""
    if (raw === " ") return " "
    const trimmed = raw.trim()
    if (!trimmed) return null
    const lower = trimmed.toLowerCase()
    if (KEY_ALIASES[lower]) return KEY_ALIASES[lower]
    if (/^f(?:[1-9]|1[0-2])$/.test(lower)) return lower.toUpperCase()
    for (const name of NAMED_KEYS)
        if (name.toLowerCase() === lower) return name
    const tokens = tokenizeMapKey(trimmed)
    return tokens.length === 1 ? tokens[0] : null
}
