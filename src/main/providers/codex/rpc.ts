/** The lines of `codex app-server`: JSON-RPC 2.0 without its `jsonrpc` field. The one way a line becomes a message. */
import { isRecord } from '@shared/guards'

/** Codex picks the ids of its requests and Apiary picks its own: the two never stand for each other. */
export type CodexRequestId = string | number

export const CODEX_RPC = {
  invalidRequest: -32600, methodNotFound: -32601, invalidParams: -32602, internal: -32603, overloaded: -32001,
} as const

/** An error Codex answered with, or one a request handler answers it with. */
export class CodexError extends Error {
  constructor(readonly code: number, message: string, readonly data: unknown = undefined) {
    super(message)
    this.name = 'CodexError'
  }
}

/** Why a line was dropped. It is all that is logged of it. */
export type DroppedLine = 'not-json' | 'not-object' | 'bad-id' | 'bad-method' | 'bad-error' | 'bad-shape' | 'unknown-id'

export type CodexMessage =
  | { kind: 'request'; id: CodexRequestId; method: string; params: unknown }
  | { kind: 'notification'; method: string; params: unknown }
  | { kind: 'result'; id: CodexRequestId; result: unknown }
  | { kind: 'error'; id: CodexRequestId; error: CodexError }
  | { kind: 'bad'; reason: DroppedLine }

const isRequestId = (v: unknown): v is CodexRequestId => typeof v === 'string' || Number.isSafeInteger(v)

function answerIn(id: CodexRequestId, message: Record<string, unknown>): CodexMessage {
  const { error } = message
  if (error === undefined) return 'result' in message ? { kind: 'result', id, result: message.result } : { kind: 'bad', reason: 'bad-shape' }
  if (!isRecord(error) || typeof error.code !== 'number' || typeof error.message !== 'string') return { kind: 'bad', reason: 'bad-error' }
  return { kind: 'error', id, error: new CodexError(error.code, error.message, error.data) }
}

export function readCodexLine(frame: string): CodexMessage {
  let message: unknown
  try {
    message = JSON.parse(frame)
  } catch {
    return { kind: 'bad', reason: 'not-json' }
  }
  if (!isRecord(message)) return { kind: 'bad', reason: 'not-object' }
  const { id, method, params } = message
  if (id !== undefined && !isRequestId(id)) return { kind: 'bad', reason: 'bad-id' }
  if (method === undefined) return id === undefined ? { kind: 'bad', reason: 'bad-shape' } : answerIn(id, message)
  if (typeof method !== 'string') return { kind: 'bad', reason: 'bad-method' }
  return id === undefined ? { kind: 'notification', method, params } : { kind: 'request', id, method, params }
}
