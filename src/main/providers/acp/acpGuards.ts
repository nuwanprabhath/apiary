/** A line from the agent is data from outside: this is the only way it becomes a message. */
import { isRecord } from '@shared/guards'
import type { DroppedKind, IncomingMessage, RpcId } from './acpTypes'

const isRpcId = (v: unknown): v is RpcId => typeof v === 'string' || typeof v === 'number'
const bad = (reason: DroppedKind): IncomingMessage => ({ kind: 'bad', reason })

/** A JSON-RPC message, not a line of a session's JSONL, which only `decodeEntry` reads. */
function jsonOf(text: string): { value: unknown } | null {
  try {
    return { value: JSON.parse(text) }
  } catch {
    return null
  }
}

export function readMessage(text: string): IncomingMessage {
  const parsed = jsonOf(text)
  if (parsed === null) return bad('not-json')
  const value = parsed.value
  if (!isRecord(value)) return bad('not-object')
  if (value.jsonrpc !== '2.0') return bad('bad-version')
  const { id, method, error } = value
  if (id !== undefined && !isRpcId(id)) return bad('bad-id')
  if (method !== undefined) {
    if (typeof method !== 'string') return bad('bad-method')
    return id === undefined
      ? { kind: 'notification', method, params: value.params }
      : { kind: 'request', id, method, params: value.params }
  }
  if (id === undefined) return bad('bad-shape')
  if (error !== undefined) {
    if (!isRecord(error) || typeof error.code !== 'number' || typeof error.message !== 'string') return bad('bad-error')
    return { kind: 'error', id, code: error.code, message: error.message, data: error.data }
  }
  return 'result' in value ? { kind: 'result', id, result: value.result } : bad('bad-shape')
}

export const acpString = (v: unknown): string => (typeof v === 'string' ? v : '')
export const acpRecords = (v: unknown): Record<string, unknown>[] => (Array.isArray(v) ? v.filter(isRecord) : [])
export const contentText = (content: unknown): string => (isRecord(content) ? acpString(content.text) : '')
