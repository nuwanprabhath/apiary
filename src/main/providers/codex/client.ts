/** One `codex app-server`, asked and answering: requests both ways, the handshake, and a clean end when it dies. */
import { errorMessage } from '@shared/errors'
import { fireAndForget } from '../../log/fireAndForget'
import { log } from '../../log/logger'
import type { LineTransport } from '../program/agentProgram'
import { METHOD_NOT_FOUND, unansweredIn } from '../program/words'
import { versionOfServer } from './probe'
import { CODEX_RPC, CodexError, readCodexLine, type CodexRequestId, type DroppedLine } from './rpc'

/** What a request handler resolves with when Codex has settled the request itself: nothing is sent for it. */
export const SETTLED_BY_CODEX = Symbol('settled by Codex')

export interface CodexClientDeps {
  transport: LineTransport
  /** How long a request may take unless it says otherwise. */
  timeoutMs?: number
  /** Answers Codex's own requests; a `CodexError` it rejects with is the answer. */
  onRequest?: (method: string, params: unknown, id: CodexRequestId) => Promise<unknown>
  onNotification?: (method: string, params: unknown) => void
  onClose?: (reason: Error) => void
  onDropped?: (kind: DroppedLine) => void
}

interface Asked {
  method: string
  params: unknown
  timeoutMs: number
  /** How often it was refused because Codex was overloaded. */
  refusals: number
  timer: ReturnType<typeof setTimeout> | null
  resolve: (result: unknown) => void
  reject: (error: Error) => void
}

const ANSWER_LIMIT_MS = 30_000
/** The wait before each new try of a request Codex was too busy to take. */
const OVERLOAD_WAITS_MS = [250, 1_000, 4_000]

export class CodexClient {
  private readonly pending = new Map<CodexRequestId, Asked>()
  /** Refused by an overloaded Codex, and waiting to be sent again. */
  private readonly resting = new Set<Asked>()
  private nextId = 0
  private closed: Error | null = null
  private handshake: Promise<{ version: string | null }> | null = null

  constructor(private readonly deps: CodexClientDeps) {
    deps.transport.onLine((line) => { this.receive(line) })
    deps.transport.onClose((reason) => { this.close(reason) })
  }

  /** Greets the process, once however often it is asked. The experimental interface is never opted into. */
  initialize(apiaryVersion: string): Promise<{ version: string | null }> {
    return this.handshake ??= this.ask('initialize', { clientInfo: { name: 'apiary', title: 'Apiary', version: apiaryVersion } }).then((result) => {
      this.write({ method: 'initialized' })
      return { version: versionOfServer(result) }
    })
  }

  /** Sent once the handshake is done. */
  request(method: string, params?: unknown, options: { timeoutMs?: number } = {}): Promise<unknown> {
    if (this.handshake === null) return Promise.reject(new Error(`${method} was asked before the handshake`))
    return this.handshake.then(() => this.ask(method, params, options.timeoutMs))
  }

  private ask(method: string, params: unknown, timeoutMs = this.deps.timeoutMs ?? ANSWER_LIMIT_MS): Promise<unknown> {
    if (this.closed !== null) return Promise.reject(this.closed)
    return new Promise((resolve, reject) => { this.send({ method, params, timeoutMs, refusals: 0, timer: null, resolve, reject }) })
  }

  private send(asked: Asked): void {
    const id = this.nextId++
    asked.timer = setTimeout(() => {
      this.pending.delete(id)
      asked.reject(new Error(unansweredIn(asked.method, asked.timeoutMs)))
    }, asked.timeoutMs)
    this.pending.set(id, asked)
    this.write({ method: asked.method, id, params: asked.params })
  }

  /** True when `asked` will be sent again after a wait. An overloaded Codex has done nothing with it. */
  private retries(asked: Asked, error: CodexError): boolean {
    const wait = error.code === CODEX_RPC.overloaded ? OVERLOAD_WAITS_MS[asked.refusals] : undefined
    if (wait === undefined) return false
    asked.refusals += 1
    this.resting.add(asked)
    asked.timer = setTimeout(() => { this.resting.delete(asked); this.send(asked) }, wait)
    return true
  }

  private write(message: Record<string, unknown>): void {
    if (this.closed === null) this.deps.transport.send(JSON.stringify(message))
  }

  private drop(kind: DroppedLine): void {
    log.warn('chat', `dropped a message from Codex: ${kind}`)
    this.deps.onDropped?.(kind)
  }

  private receive(line: string): void {
    const message = readCodexLine(line)
    switch (message.kind) {
      case 'bad': this.drop(message.reason); return
      case 'notification': this.deps.onNotification?.(message.method, message.params); return
      case 'request': this.serve(message.id, message.method, message.params); return
      case 'result': this.take(message.id)?.resolve(message.result); return
      case 'error': {
        const asked = this.take(message.id)
        if (asked !== null && !this.retries(asked, message.error)) asked.reject(message.error)
      }
    }
  }

  private take(id: CodexRequestId): Asked | null {
    const asked = this.pending.get(id)
    if (asked === undefined) { this.drop('unknown-id'); return null }
    this.pending.delete(id)
    if (asked.timer !== null) clearTimeout(asked.timer)
    return asked
  }

  /** Every request gets an answer: one left open holds up the turn. */
  private serve(id: CodexRequestId, method: string, params: unknown): void {
    const answer = this.deps.onRequest?.(method, params, id) ?? Promise.reject(new CodexError(CODEX_RPC.methodNotFound, METHOD_NOT_FOUND))
    fireAndForget(answer.then(
      (result) => { if (result !== SETTLED_BY_CODEX) this.write({ id, result: result ?? {} }) },
      (error: unknown) => {
        const refused = error instanceof CodexError
        if (!refused) log.warn('chat', 'a request from Codex could not be answered', { error: errorMessage(error) })
        this.write({ id, error: refused ? { code: error.code, message: error.message } : { code: CODEX_RPC.internal, message: 'Internal error' } })
      },
    ), 'chat')
  }

  private close(reason: Error): void {
    if (this.closed !== null) return
    this.closed = reason
    for (const asked of [...this.pending.values(), ...this.resting]) {
      if (asked.timer !== null) clearTimeout(asked.timer)
      asked.reject(reason)
    }
    this.pending.clear()
    this.resting.clear()
    this.deps.onClose?.(reason)
  }
}
