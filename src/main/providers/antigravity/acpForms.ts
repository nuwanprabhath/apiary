/** What agy asks of the person: its permission and `elicitation/create` requests, held as cards. */
import { ASK_USER_QUESTION, answersProblem, type AskInput } from '@shared/askQuestion'
import type { ChatDecision, ChatElicitationAnswer, ChatElicitationField } from '@shared/domain/chat'
import type { NormalizedChatEvent } from '@shared/domain/chatEvents'
import { isRecord } from '@shared/guards'
import { AcpError, RPC_METHOD_NOT_FOUND } from '../acp/acpTypes'
import { agyPermissionRequest, agyString, optionIdFor } from './acpEvents'

export type ElicitationReply = { action: 'accept'; content: Record<string, string> } | { action: 'decline' }

export type Elicitation =
  | { kind: 'question'; input: AskInput; answer: (answers: Record<string, string>) => ElicitationReply }
  | { kind: 'form'; message: string; fields: ChatElicitationField[] }
  | { kind: 'decline'; text: string }

const OTHER = '_other'
const MAX_CHOICE_QUESTIONS = 4

interface Choice { name: string; title: string; options: { value: string; label: string }[] }
type Property = readonly [string, Record<string, unknown>]

/** A property offering 2 to 4 `oneOf` choices; null otherwise. */
function choiceOf(name: string, schema: Record<string, unknown>): Choice | null {
  const oneOf: unknown = schema.oneOf
  if (!Array.isArray(oneOf) || oneOf.length < 2 || oneOf.length > 4) return null
  const options = oneOf.flatMap((o: unknown) => (isRecord(o) && typeof o.const === 'string' ? [{ value: o.const, label: agyString(o.title) || o.const }] : []))
  return options.length === oneOf.length ? { name, title: agyString(schema.title) || name, options } : null
}

const isPlainText = (schema: Record<string, unknown>): boolean => schema.type === 'string' && schema.oneOf === undefined && schema.enum === undefined

function questionCard(choices: Choice[], others: ReadonlySet<string>): Elicitation {
  // The answers come back keyed by question text, so no two may read the same.
  const asked = choices.map((c, i) => ({ ...c, question: choices.findIndex((o) => o.title === c.title) === i ? c.title : `${c.title} (${String(i + 1)})` }))
  return {
    kind: 'question',
    input: {
      questions: asked.map((c) => ({ question: c.question, header: '', multiSelect: false, options: c.options.map((o) => ({ label: o.label, description: '' })) })),
    },
    answer: (answers) => {
      const content: Record<string, string> = {}
      for (const c of asked) {
        const given = answers[c.question] ?? ''
        const picked = c.options.find((o) => o.label === given)
        if (picked !== undefined) content[c.name] = picked.value
        else if (others.has(c.name)) content[`${c.name}${OTHER}`] = given
        else return { action: 'decline' }
      }
      return { action: 'accept', content }
    },
  }
}

export function readElicitation(params: unknown): Elicitation {
  const message = isRecord(params) ? agyString(params.message) : ''
  const schema = isRecord(params) && isRecord(params.requestedSchema) ? params.requestedSchema : {}
  const properties: Property[] = Object.entries(isRecord(schema.properties) ? schema.properties : {})
    .flatMap(([name, value]): Property[] => (isRecord(value) ? [[name, value]] : []))
  const names = new Set(properties.map(([name]) => name))
  const isOther = ([name, value]: Property): boolean => name.endsWith(OTHER) && names.has(name.slice(0, -OTHER.length)) && isPlainText(value)
  const asked = properties.filter((p) => !isOther(p))
  const choices = asked.flatMap(([name, value]) => choiceOf(name, value) ?? [])
  if (asked.length > 0 && choices.length === asked.length && asked.length <= MAX_CHOICE_QUESTIONS) {
    return questionCard(choices, new Set(properties.filter(isOther).map(([name]) => name.slice(0, -OTHER.length))))
  }
  if (properties.length > 0 && properties.every(([, value]) => isPlainText(value))) {
    return { kind: 'form', message, fields: properties.map(([name, value]) => ({ name, title: agyString(value.title) || name, default: agyString(value.default) })) }
  }
  const titles = properties.map(([name, value]) => `- ${agyString(value.title) || name}`).join('\n')
  return { kind: 'decline', text: `Antigravity asked something Apiary cannot show as a form. Answer it in your next message.\n\n${message}\n${titles}`.trim() }
}

type Card =
  | { kind: 'permission'; params: unknown; reply: (answer: unknown) => void }
  | { kind: 'question'; input: AskInput; answer: (answers: Record<string, string>) => ElicitationReply; reply: (answer: unknown) => void }
  | { kind: 'form'; fields: ChatElicitationField[]; reply: (answer: unknown) => void }

export interface AgyCardsDeps {
  emit: (event: NormalizedChatEvent) => void
  denied: () => void
  /** A form that cannot be shown: its question, as a line of the chat. */
  note: (text: string) => void
}

/** agy's requests waiting on the person. Its request ids are strings of its own; a card's id is Apiary's. */
export class AgyCards {
  private readonly open = new Map<string, Card>()
  private count = 0

  constructor(private readonly deps: AgyCardsDeps) {}

  get size(): number {
    return this.open.size
  }

  /** The answer agy gets, once there is one. */
  ask(method: string, params: unknown): Promise<unknown> {
    if (method === 'session/request_permission') return this.hold((requestId, reply) => {
      this.open.set(requestId, { kind: 'permission', params, reply })
      this.deps.emit({ type: 'permission-asked', request: agyPermissionRequest(params, requestId) })
    })
    if (method !== 'elicitation/create') return Promise.reject(new AcpError(RPC_METHOD_NOT_FOUND, 'Method not found'))
    const ask = readElicitation(params)
    if (ask.kind === 'decline') {
      this.deps.note(ask.text)
      return Promise.resolve({ action: 'decline' })
    }
    return this.hold((requestId, reply) => {
      if (ask.kind === 'question') {
        this.open.set(requestId, { kind: 'question', input: ask.input, answer: ask.answer, reply })
        const request = { requestId, toolName: ASK_USER_QUESTION, description: '', input: ask.input, canAlwaysAllow: false }
        this.deps.emit({ type: 'permission-asked', request })
        return
      }
      this.open.set(requestId, { kind: 'form', fields: ask.fields, reply })
      this.deps.emit({ type: 'form-asked', form: { requestId, serverName: 'Antigravity', message: ask.message, fields: ask.fields } })
    })
  }

  private hold(show: (requestId: string, reply: (answer: unknown) => void) => void): Promise<unknown> {
    this.count += 1
    return new Promise((resolve) => { show(`agy-${String(this.count)}`, resolve) })
  }

  private close(requestId: string, card: Card, answer: unknown): void {
    this.open.delete(requestId)
    card.reply(answer)
    this.deps.emit(card.kind === 'form' ? { type: 'form-closed', requestId } : { type: 'permission-closed', requestId })
  }

  /** Never a wider permission than the button: without that option the card stays and says so. */
  respond(requestId: string, decision: ChatDecision): void {
    const card = this.open.get(requestId)
    if (card?.kind === 'question') {
      if (decision.behavior === 'deny') { this.close(requestId, card, { action: 'decline' }); return }
      const problem = answersProblem(card.input, decision.answers)
      if (problem !== null) throw new Error(problem)
      this.close(requestId, card, card.answer(decision.answers ?? {}))
      return
    }
    if (card?.kind !== 'permission') return
    const optionId = optionIdFor(card.params, decision)
    if (optionId === null) {
      const button = decision.behavior === 'allow' ? 'allow' : 'deny'
      const request = agyPermissionRequest(card.params, requestId)
      this.deps.emit({ type: 'permission-asked', request: { ...request, description: `Antigravity offered no way to ${button} this once. Press Stop to end the turn.` } })
      return
    }
    if (decision.behavior === 'deny') this.deps.denied()
    this.close(requestId, card, { outcome: { outcome: 'selected', optionId } })
  }

  answerForm(requestId: string, answer: ChatElicitationAnswer): void {
    const card = this.open.get(requestId)
    if (card?.kind !== 'form') return
    const reply = answer.action === 'accept'
      ? { action: 'accept', content: Object.fromEntries(card.fields.map((f) => [f.name, answer.content[f.name] ?? f.default])) }
      : { action: 'decline' }
    this.close(requestId, card, reply)
  }

  /** The turn is being stopped, or the process is gone. */
  cancel(): void {
    for (const [requestId, card] of [...this.open]) {
      this.close(requestId, card, card.kind === 'permission' ? { outcome: { outcome: 'cancelled' } } : { action: 'cancel' })
    }
  }
}
