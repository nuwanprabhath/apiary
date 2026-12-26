/** What an ACP agent asks of the person, held as cards until each is answered. */
import { randomUUID } from 'node:crypto'
import type { ChatDecision, ChatElicitationAnswer } from '@shared/domain/chat'
import type { NormalizedChatEvent } from '@shared/domain/chatEvents'
import { METHOD_NOT_FOUND } from '../program/words'
import { AcpError, RPC_METHOD_NOT_FOUND } from './acpTypes'
import type { AcpAsk, AcpDialect } from './dialect'

type Card = Exclude<AcpAsk, { kind: 'refused' }> & { settle: (result: unknown) => void }

export interface AcpCardsDeps {
  dialect: Pick<AcpDialect, 'permission' | 'question'>
  emit: (event: NormalizedChatEvent) => void
  denied: () => void
  /** A question that cannot be shown, as a line of the chat. */
  note: (text: string) => void
}

function refuses(card: Extract<Card, { kind: 'permission' }>, decision: ChatDecision): boolean {
  if (decision.behavior !== 'choose') return decision.behavior === 'deny'
  const kind = card.request.options?.find((o) => o.id === decision.optionId)?.kind
  return kind === 'reject-once' || kind === 'reject-always'
}

/** What lets an agent read the one file it asks for; null for any other request. */
function allowedOnce(ask: Exclude<AcpAsk, { kind: 'refused' }>): unknown {
  if (ask.kind !== 'permission' || ask.reads !== true) return null
  const reply = ask.reply({ behavior: 'allow' })
  return 'problem' in reply ? null : reply.result
}

/** The agent's requests waiting on the person. Its request ids are its own; a card's id is Apiary's. */
export class AcpCards {
  private readonly open = new Map<string, Card>()
  private readsAllowed = false

  constructor(private readonly deps: AcpCardsDeps) {}

  get size(): number {
    return this.open.size
  }

  get ids(): string[] {
    return [...this.open.keys()]
  }

  /** The answer the agent gets, once there is one. */
  ask(method: string, params: unknown): Promise<unknown> {
    const { dialect } = this.deps
    if (method === 'session/request_permission') return this.hold(dialect.permission(params))
    if (method === 'elicitation/create') return this.hold(dialect.question(params))
    return Promise.reject(new AcpError(RPC_METHOD_NOT_FOUND, METHOD_NOT_FOUND))
  }

  /** Whether reading a file needs no card, those that wait included. */
  allowReads(allowed: boolean): void {
    this.readsAllowed = allowed
    if (!allowed) return
    for (const [requestId, card] of [...this.open]) {
      const result = allowedOnce(card)
      if (result !== null) this.close(requestId, card, result)
    }
  }

  private hold(ask: AcpAsk): Promise<unknown> {
    if (ask.kind === 'refused') {
      this.deps.note(ask.note)
      return Promise.resolve(ask.result)
    }
    const read = this.readsAllowed ? allowedOnce(ask) : null
    if (read !== null) return Promise.resolve(read)
    if (typeof ask.note === 'string') this.deps.note(ask.note)
    return new Promise((settle) => {
      // Never one an earlier run of the chat used: a late answer would be taken for this card's.
      const requestId = randomUUID()
      this.open.set(requestId, { ...ask, settle })
      this.deps.emit(ask.kind === 'form' ? { type: 'form-asked', form: { ...ask.form, requestId } } : { type: 'permission-asked', request: { ...ask.request, requestId } })
    })
  }

  private close(requestId: string, card: Card, result: unknown): void {
    this.open.delete(requestId)
    card.settle(result)
    this.deps.emit(card.kind === 'form' ? { type: 'form-closed', requestId } : { type: 'permission-closed', requestId })
  }

  /** A permission the agent gave no option for stays, and says so. */
  respond(requestId: string, decision: ChatDecision): void {
    const card = this.open.get(requestId)
    if (card === undefined || card.kind === 'form') return
    const reply = card.reply(decision)
    if ('problem' in reply) {
      if (card.kind === 'question') throw new Error(reply.problem)
      this.deps.emit({ type: 'permission-asked', request: { ...card.request, requestId, description: reply.problem } })
      return
    }
    if (card.kind === 'permission' && card.background !== true && refuses(card, decision)) this.deps.denied()
    this.close(requestId, card, reply.result)
  }

  answerForm(requestId: string, answer: ChatElicitationAnswer): void {
    const card = this.open.get(requestId)
    if (card?.kind !== 'form') return
    const reply = card.reply(answer)
    if ('problem' in reply) throw new Error(reply.problem)
    this.close(requestId, card, reply.result)
  }

  /** The turn is over, or the process is. `goesOn`: work in the background does, and its cards stay. */
  cancel(goesOn = false): void {
    for (const [requestId, card] of [...this.open]) if (!goesOn || card.background !== true) this.close(requestId, card, card.cancelled)
  }
}
