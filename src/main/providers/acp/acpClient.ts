/** JSON-RPC over lines, both ways. It knows ACP's framing and nothing of any one agent. */
import { fireAndForget } from '../../log/fireAndForget'
import { log } from '../../log/logger'
import { readMessage } from './acpGuards'
import { AcpError, RPC_INTERNAL_ERROR, RPC_METHOD_NOT_FOUND, type DroppedKind, type RpcId } from './acpTypes'

/** Where the lines go and come from. `onClose` fires once, when nothing more can pass. */
export interface LineTransport {
  send(line: string): void
  onLine(listener: (line: string) => void): void
  onClose(listener: (reason: string) => void): void
}

export interface AcpClientDeps {
  transport: LineTransport
  /** How long a request may take unless it says otherwise. */
  timeoutMs?: number
  /** Answers the agent's own requests; an `AcpError` it rejects with is the answer. */
  onRequest?: (method: string, params: unknown) => Promise<unknown>
  onNotification?: (method: string, params: unknown) => void
  onClose?: (reason: string) => void
  onDropped?: (kind: DroppedKind) => void
}

interface Pending {
  resolve: (result: unknown) => void
  reject: (error: Error) => void
  timer: ReturnType<typeof setTimeout> | null
}

const DEFAULT_TIMEOUT_MS = 30_000
/** Capabilities Apiary never offers. */
const NEVER_OFFERED = /^(fs|terminal)\//

export class AcpClient {
  private readonly pending = new Map<RpcId, Pending>()
  private nextId = 1
  private closed: string | null = null

  constructor(private readonly deps: AcpClientDeps) {
    deps.transport.onLine((line) => { this.receive(line) })
    deps.transport.onClose((reason) => { this.close(reason) })
  }

  /** `timeoutMs: null` for a request that lasts as long as its work, such as a prompt. */
  request(method: string, params?: unknown, options: { timeoutMs?: number | null } = {}): Promise<unknown> {
    if (this.closed !== null) return Promise.reject(new Error(this.closed))
    const id = this.nextId++
    const timeoutMs = options.timeoutMs === undefined ? this.deps.timeoutMs ?? DEFAULT_TIMEOUT_MS : options.timeoutMs
    return new Promise((resolve, reject) => {
      const timer = timeoutMs === null ? null : setTimeout(() => {
        this.pending.delete(id)
        reject(new Error(`${method} was not answered in ${String(timeoutMs)} ms`))
      }, timeoutMs)
      this.pending.set(id, { resolve, reject, timer })
      this.write({ id, method, params })
    })
  }

  notify(method: string, params?: unknown): void {
    this.write({ method, params })
  }

  private write(message: Record<string, unknown>): void {
    if (this.closed === null) this.deps.transport.send(JSON.stringify({ jsonrpc: '2.0', ...message }))
  }

  private drop(kind: DroppedKind): void {
    log.warn('chat', `dropped a message from an agent: ${kind}`)
    this.deps.onDropped?.(kind)
  }

  private receive(line: string): void {
    const message = readMessage(line)
    switch (message.kind) {
      case 'bad': this.drop(message.reason); return
      case 'notification': this.deps.onNotification?.(message.method, message.params); return
      case 'request': this.serve(message.id, message.method, message.params); return
      case 'result': this.take(message.id)?.resolve(message.result); return
      case 'error': this.take(message.id)?.reject(new AcpError(message.code, message.message))
    }
  }

  private take(id: RpcId): Pending | null {
    const waiting = this.pending.get(id)
    if (waiting === undefined) { this.drop('unknown-id'); return null }
    this.pending.delete(id)
    if (waiting.timer !== null) clearTimeout(waiting.timer)
    return waiting
  }

  private serve(id: RpcId, method: string, params: unknown): void {
    const handler = this.deps.onRequest
    if (handler === undefined || NEVER_OFFERED.test(method)) {
      this.write({ id, error: { code: RPC_METHOD_NOT_FOUND, message: 'Method not found' } })
      return
    }
    fireAndForget(handler(method, params).then(
      (result) => { this.write({ id, result: result ?? null }) },
      (error: unknown) => {
        const refused = error instanceof AcpError
        if (!refused) log.warn('chat', 'a request from an agent could not be answered')
        this.write({ id, error: refused ? { code: error.code, message: error.message } : { code: RPC_INTERNAL_ERROR, message: 'Internal error' } })
      },
    ), 'chat')
  }

  private close(reason: string): void {
    if (this.closed !== null) return
    this.closed = reason
    for (const waiting of this.pending.values()) {
      if (waiting.timer !== null) clearTimeout(waiting.timer)
      waiting.reject(new Error(reason))
    }
    this.pending.clear()
    this.deps.onClose?.(reason)
  }
}
