/**
 * The contenteditable platform layer, split by responsibility:
 *
 * - `dom/model.ts` — the block model, caret mapping and block-local motion
 *   targets (the O(block) read path);
 * - `dom/keys.ts` — synthetic key/beforeinput dispatch, the settle signal and
 *   the rich delete cascade (the write path).
 *
 * This barrel keeps existing imports stable while consumers migrate to the
 * narrower module that owns their concern. New command code should import the
 * narrow module, not this barrel.
 */
export * from "./dom/model"
export * from "./dom/keys"
