/** Codex's requests waiting on the person, each a card until it is answered, taken back or stopped. */
import { randomUUID } from 'node:crypto'
import type { ChatDecision, ChatElicitationAnswer } from '@shared/domain/chat'
import type { NormalizedChatEvent } from '@shared/domain/chatEvents'
import { isRecord } from '@shared/guards'
import { answerTo, plainAnswer } from '@shared/permissionOptions'
import { METHOD_NOT_FOUND } from '../program/words'
import { accessApproval, changeApproval, commandApproval, type CodexAsk, type Reply } from './approvals'
import { SETTLED_BY_CODEX } from './client'
import { elicitation, userQuestions } from './questions'
import { CODEX_RPC, CodexError, type CodexRequestId } from './rpc'

export interface CodexCardsDeps {
  emit: (event: NormalizedChatEvent) => void
  /** The files of the change an approval is about (`CodexUpdates.changesOf`). */
  changesOf: (turnId: unknown, itemId: unknown) => unknown
  /** The person said no. Codex takes no words with that: `message` is for a steer. */
  denied: (message: string | null) => void
  /** Something was refused without asking: why, as a line of the chat. */
  note: (text: string) => void
}

type Held = Exclude<CodexAsk, { kind: 'refused' }>
interface Card { ask: Held; answer: (result: unknown) => void }

export class CodexCards {
  private readonly open = new Map<string, Card>()
  /** Each card by the id of Codex's request, which it names when it takes one back. */
  private readonly byRequest = new Map<CodexRequestId, string>()

  constructor(private readonly deps: CodexCardsDeps) {}

  get size(): number { return this.open.size }

  private read(method: string, params: Record<string, unknown>): CodexAsk | null {
    switch (method) {
      case 'item/commandExecution/requestApproval': return commandApproval(params)
      case 'item/fileChange/requestApproval': return changeApproval(params, this.deps.changesOf(params.turnId, params.itemId))
      case 'item/permissions/requestApproval': return accessApproval(params)
      case 'mcpServer/elicitation/request': return elicitation(params)
      case 'item/tool/requestUserInput': return userQuestions(params)
      default: return null
    }
  }

  /** The answer Codex gets, once there is one. Also a request no reader knows is answered, or its turn would hang. */
  ask(method: string, params: unknown, id: CodexRequestId): Promise<unknown> {
    const ask = this.read(method, isRecord(params) ? params : {})
    if (ask === null) {
      this.deps.note(`Codex asked for something Apiary does not know (${method}), so it was refused. An update of Apiary may fix it.`)
      return Promise.reject(new CodexError(CODEX_RPC.methodNotFound, METHOD_NOT_FOUND))
    }
    if (ask.kind === 'refused') {
      this.deps.note(ask.note)
      return Promise.resolve(ask.result)
    }
    // Never one an earlier run of the chat used: a late answer would be taken for this card's.
    const requestId = randomUUID()
    return new Promise((answer) => {
      this.open.set(requestId, { ask, answer })
      this.byRequest.set(id, requestId)
      this.deps.emit(ask.kind === 'form' ? { type: 'form-asked', form: { requestId, ...ask.form } } : { type: 'permission-asked', request: { requestId, ...ask.request } })
    })
  }

  private close(requestId: string, card: Card, result: unknown): void {
    this.open.delete(requestId)
    for (const [id, own] of this.byRequest) if (own === requestId) this.byRequest.delete(id)
    card.answer(result)
    this.deps.emit({ type: card.ask.kind === 'form' ? 'form-closed' : 'permission-closed', requestId })
  }

  private replyTo(requestId: string, ask: Exclude<Held, { kind: 'form' }>, answer: ChatDecision): Reply {
    if (ask.kind === 'question') return ask.reply(plainAnswer(answer))
    const chosen = answerTo({ requestId, ...ask.request }, answer)
    const choice = chosen.behavior === 'choose' ? ask.choices.find((c) => c.id === chosen.optionId) : undefined
    return choice === undefined ? { problem: 'Codex offered no way to refuse this. Press Stop to end its answer.' } : { result: choice.result }
  }

  /** Throws, with the card still open, when the answer cannot be sent as it is. */
  respond(requestId: string, answer: ChatDecision): void {
    const card = this.open.get(requestId)
    if (card === undefined || card.ask.kind === 'form') return
    const { ask } = card
    const reply = this.replyTo(requestId, ask, answer)
    if ('problem' in reply) throw new Error(reply.problem)
    this.close(requestId, card, reply.result)
    if (answer.behavior === 'allow') return
    if (answer.behavior === 'choose' && !(ask.kind === 'permission' && ask.choices.some((c) => c.id === answer.optionId && c.kind === 'reject-once'))) return
    const words = answer.message?.trim() ?? ''
    this.deps.denied(words === '' ? null : words)
  }

  answerForm(requestId: string, answer: ChatElicitationAnswer): void {
    const card = this.open.get(requestId)
    if (card?.ask.kind === 'form') this.close(requestId, card, card.ask.reply(answer))
  }

  /** `serverRequest/resolved`: Codex settled it, or gave up on it, so no answer is sent. */
  takenBack(params: unknown): void {
    const id = isRecord(params) ? params.requestId : null
    const requestId = typeof id === 'string' || typeof id === 'number' ? this.byRequest.get(id) : undefined
    const card = requestId === undefined ? undefined : this.open.get(requestId)
    if (requestId !== undefined && card !== undefined) this.close(requestId, card, SETTLED_BY_CODEX)
  }

  /** The turn is being stopped, or the process is gone: nothing is allowed. */
  cancel(): void {
    for (const [requestId, card] of [...this.open]) this.close(requestId, card, card.ask.onStop)
  }
}
