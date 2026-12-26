/** JSON-RPC 2.0 as an ACP agent speaks it over lines. */

/** The agent picks strings; ours are numbers. The two never stand for each other. */
export type RpcId = string | number

export const RPC_METHOD_NOT_FOUND = -32601
export const RPC_INTERNAL_ERROR = -32603

/** A JSON-RPC error: one the agent answered with, or one a request handler answers it with. */
export class AcpError extends Error {
  /** `data`: what the agent says beside its words, such as when a limit lifts. */
  constructor(readonly code: number, message: string, readonly data?: unknown) {
    super(message)
    this.name = 'AcpError'
  }
}

/** Why a line was dropped. It is all that is logged of it. */
export type DroppedKind = 'not-json' | 'not-object' | 'bad-version' | 'bad-id' | 'bad-method' | 'bad-error' | 'bad-shape' | 'unknown-id'

export type IncomingMessage =
  | { kind: 'request'; id: RpcId; method: string; params: unknown }
  | { kind: 'notification'; method: string; params: unknown }
  | { kind: 'result'; id: RpcId; result: unknown }
  | { kind: 'error'; id: RpcId; code: number; message: string; data: unknown }
  | { kind: 'bad'; reason: DroppedKind }
