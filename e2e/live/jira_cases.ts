/** Jira-specific live cases. These assert block structure through the Jira
 * probe, which the shared plain-text matrix cannot distinguish from a soft
 * line break inside one paragraph. */
import { Key } from "selenium-webdriver"
import {
    currentTarget,
    place,
    resetDocument,
} from "../matrix"
import type { LiveSiteCase } from "./profile"

async function blockTexts(): Promise<string[]> {
    const blocks = JSON.parse(await currentTarget().docJSON()) as
        Array<{ text?: string }>
    return blocks.map(block => block.text ?? "")
}

async function expectBlocks(texts: string[]): Promise<void> {
    const expected = JSON.stringify(texts)
    await currentTarget().waitFor(
        `paragraphs ${expected}`,
        async () => JSON.stringify(await blockTexts()) === expected,
    )
}

async function openSoftLine(key: "o" | "O"): Promise<void> {
    await resetDocument("alpha\nsecond line")
    await place("alpha", 0)
    await currentTarget().press(key)
    await currentTarget().waitForMode("insert")
}

export const jiraLiveCases: LiveSiteCase[] = [
    {
        id: "insert-promote-soft-line",
        group: "insert",
        run: async () => {
            await openSoftLine("o")
            await currentTarget().press(Key.ENTER)
            await expectBlocks(["alpha", "", "second line"])
            await currentTarget().press("NEW")
            await currentTarget().press(Key.ESCAPE)
            await currentTarget().waitForMode("input")
            await expectBlocks(["alpha", "NEW", "second line"])

            await openSoftLine("O")
            await currentTarget().press(Key.ENTER)
            await expectBlocks(["", "alpha", "second line"])
            await currentTarget().press("NEW")
            await currentTarget().press(Key.ESCAPE)
            await currentTarget().waitForMode("input")
            await expectBlocks(["NEW", "alpha", "second line"])
        },
    },
]
