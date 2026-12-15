/** The local-sandbox implementation of MatrixTarget: drives an EditorSession
 * and reads the page-side sandbox contract (`window.reset`, `docText`,
 * `placeAt`, ...). Keeps the shared matrix cases free of local test plumbing. */
import { By, Key } from "selenium-webdriver"
import { EditorSession } from "./editor_session"
import type { Sandbox } from "./sandboxes/registry"
import type { MatrixRange, MatrixTarget } from "./matrix"

/** Slate publishes its native selection through React's scheduler, so the
 * engine needs a little longer before it sees the new caret. Other
 * model-owned editors settle on the next frames. */
const PLACE_SETTLE_MS: Record<string, number> = { slate: 100 }

export function createSandboxTarget(
    session: EditorSession,
    sandbox: Sandbox,
): MatrixTarget {
    const editorId = sandbox.editor ?? "editor"
    const selector = sandbox.focus ?? `#${editorId}`
    const target: MatrixTarget = {
        id: sandbox.id,
        editor: sandbox.editor,
        settleMs: PLACE_SETTLE_MS[sandbox.id],
        press: (...keys) => session.press(...keys),
        pressWithPause: (keys, pauseMs) =>
            session.pressWithPause(keys, pauseMs),
        pressControl: async key => {
            await session.driver.actions()
                .keyDown(Key.CONTROL)
                .sendKeys(key)
                .keyUp(Key.CONTROL)
                .perform()
        },
        waitFor: (description, predicate, timeout, pollMs) =>
            session.waitFor(description, predicate, timeout, pollMs),
        waitForMode: (mode, timeout, pollMs) =>
            session.waitForMode(mode, timeout, pollMs),
        focusEditor: async () => {
            // Click the editor's focus target: the root for framework
            // sandboxes, or a safe text leaf for editors whose centre is
            // non-editable chrome.
            await session.driver.findElement(By.css(selector)).click()
        },
        enterInput: async () => {
            await target.focusEditor()
            const mode = await session.execute<string>(
                "return document.documentElement.dataset.vimceratopsFieldMode || ''")
            if (
                mode === "visual" || mode === "visualline" ||
                mode === "operator"
            )
                await session.press(Key.ESCAPE)
            else if (mode !== "normal")
                await session.press(Key.F8)
            await session.waitForMode("input")
        },
        resetDocument: text =>
            session.execute<boolean>(
                `return window.reset(${JSON.stringify(text)})`),
        docText: () => session.execute<string>("return window.docText()"),
        docJSON: () => session.execute<string>("return window.docJSON()"),
        selectionJSON: () =>
            session.execute<string>("return window.selectionJSON()"),
        caret: () => session.execute<number>("return window.caret()"),
        range: () => session.execute<MatrixRange>("return window.range()"),
        placeAt: (needle, offset = 0) =>
            session.execute<boolean>(
                `return window.placeAt(${JSON.stringify(needle)}, ${offset})`),
        settlePlacement: async () => {
            if (target.settleMs) {
                await session.execute(
                    `return new Promise(resolve => setTimeout(resolve, ${target.settleMs}))`)
                return
            }
            // Model-owned editors publish their DOM selection on a frame after
            // the model changes. Two frames are enough for the block model to
            // read the new caret, without a fixed wait per placement.
            await session.execute(`
                return new Promise(resolve =>
                    requestAnimationFrame(() =>
                        requestAnimationFrame(() => setTimeout(resolve, 0))))`)
        },
        mouseSelect: needle => session.execute<boolean>(`
            return (() => {
                const editor = document.getElementById(${JSON.stringify(editorId)})
                const send = target => {
                    target.dispatchEvent(new MouseEvent("mousedown", {
                        bubbles: true, button: 0,
                    }))
                    target.dispatchEvent(new MouseEvent("mouseup", {
                        bubbles: true, button: 0,
                    }))
                }
                // Hidden-textarea editors such as Ace and virtualized editors
                // such as CM6 own their selection: the page models the drag,
                // and the events still go to the real input surface so the
                // engine's mouse path runs. The press and release may move the
                // page's caret, so restore the range on both sides of them.
                if (typeof window.selectRange === "function") {
                    const active = document.activeElement || editor
                    const select = () => window.selectRange(${JSON.stringify(needle)})
                    if (!select()) return false
                    active.dispatchEvent(new MouseEvent("mousedown", {
                        bubbles: true, button: 0,
                    }))
                    if (!select()) return false
                    active.dispatchEvent(new MouseEvent("mouseup", {
                        bubbles: true, button: 0,
                    }))
                    return select()
                }
                const target = editor.isContentEditable
                    ? editor
                    : editor.querySelector('[contenteditable="true"]') || editor
                const walker = document.createTreeWalker(target, NodeFilter.SHOW_TEXT)
                let node
                while ((node = walker.nextNode())) {
                    const index = node.textContent.indexOf(${JSON.stringify(needle)})
                    if (index < 0) continue
                    document.getSelection().setBaseAndExtent(
                        node, index, node, index + ${needle.length})
                    send(target)
                    return true
                }
                return false
            })()
        `),
        typeIntoEditor: async typed => {
            const root = await session.driver.findElement(
                By.css(`#${editorId}`))
            await root.sendKeys(typed, Key.ESCAPE)
        },
    }
    return target
}
