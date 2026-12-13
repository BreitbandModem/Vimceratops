/** Shared edit-result constants for the rich edit modules. */
import type { EditResult } from "./contract"

export const REJECTED: EditResult = { ok: false, reason: "rejected" }
export const UNSUPPORTED: EditResult = { ok: false, reason: "unsupported" }
export const OK = { ok: true } as const
