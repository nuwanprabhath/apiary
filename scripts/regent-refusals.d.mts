export interface RefusedCall { tool: string; input: unknown; refusedWith: string; at: string; verdict?: 'accept' | 'refuse' | 'unreviewed'; says?: string; why?: string }
export const STATEFUL: RegExp
export function redact(v: unknown, key?: string): unknown
export function refusedCalls(jsonl: string): RefusedCall[]
export function merge(existing: RefusedCall[], found: RefusedCall[]): { calls: RefusedCall[]; added: number }
