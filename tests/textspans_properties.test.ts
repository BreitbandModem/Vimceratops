/// <reference types="jest" />
/**
 * Property-style invariants for the shared span math. These are pure string
 * functions used by every string-backed surface, so exhaustive small cases
 * are cheap; the generator includes newlines, surrogate pairs and the
 * zero-width sentinels editors use.
 */
import { blockAt, lineSpans } from "../src/vim/surface/textspans"

function mulberry32(seed: number): () => number {
    let a = seed >>> 0
    return () => {
        a = (a + 0x6d2b79f5) >>> 0
        let t = a
        t = Math.imul(t ^ (t >>> 15), t | 1)
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296
    }
}

const alphabet = ["a", "b", " ", "\n", "\n", "😀", "\u200b", "\u2060"]

function randomText(random: () => number): string {
    const length = Math.floor(random() * 40)
    let text = ""
    for (let i = 0; i < length; i++)
        text += alphabet[Math.floor(random() * alphabet.length)]
    return text
}

describe("textspans invariants", () => {
    test("blockAt covers every offset and maps back to the source", () => {
        const random = mulberry32(0x5eed)
        for (let sample = 0; sample < 200; sample++) {
            const text = randomText(random)
            for (let offset = 0; offset <= text.length; offset++) {
                const block = blockAt(text, offset)
                expect(block.id).toBe(block.from)
                expect(block.from).toBeLessThanOrEqual(offset)
                expect(offset).toBeLessThanOrEqual(block.to)
                expect(text.slice(block.from, block.to)).toBe(block.text)
                expect(block.caret).toBe(offset - block.from)
                expect(block.text.includes("\n")).toBe(false)
            }
        }
    })

    test("lineSpans tile the text exactly once", () => {
        const random = mulberry32(0xc0ffee)
        for (let sample = 0; sample < 200; sample++) {
            const text = randomText(random)
            const spans = lineSpans(text)
            expect(spans.length).toBeGreaterThan(0)
            expect(spans[0].from).toBe(0)
            for (let index = 0; index < spans.length; index++) {
                const span = spans[index]
                expect(span.from).toBeLessThanOrEqual(span.to)
                if (index + 1 < spans.length) {
                    expect(span.next).toBe(spans[index + 1].from)
                    expect(text[span.to]).toBe("\n")
                } else {
                    expect(span.next).toBe(text.length)
                    expect(span.to).toBe(text.length)
                }
            }
            const rebuilt = spans
                .map(span => text.slice(span.from, span.to))
                .join("\n")
            expect(rebuilt).toBe(text)
        }
    })

    test("UTF-16 offsets stay code-unit based, including surrogate pairs", () => {
        expect(blockAt("😀a", 0)).toMatchObject({ from: 0, to: 3, caret: 0 })
        expect(blockAt("😀a", 1)).toMatchObject({ from: 0, caret: 1 })
        expect(blockAt("😀a", 2)).toMatchObject({ from: 0, caret: 2 })
        expect(blockAt("a\n😀", 2)).toMatchObject({ from: 2, to: 4, caret: 0 })
    })
})
