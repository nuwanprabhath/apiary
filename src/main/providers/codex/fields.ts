/** The two reads every reader here starts with: what Codex sends is data from outside. */
import { isRecord } from '@shared/guards'

/** '' for anything that is not text. */
export const codexText = (v: unknown): string => (typeof v === 'string' ? v : '')
/** The objects of a list; none for anything that is not one. */
export const codexRecords = (v: unknown): Record<string, unknown>[] => (Array.isArray(v) ? v.filter(isRecord) : [])
