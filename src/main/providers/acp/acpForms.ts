/** The questions of an ACP agent that Apiary can show as cards: its permission and `elicitation/create` requests. Pure. */
import { ASK_USER_QUESTION, answersProblem, type AskInput } from '@shared/askQuestion'
import type { ChatElicitationField } from '@shared/domain/chat'
import { isRecord } from '@shared/guards'
import { plainAnswer } from '@shared/permissionOptions'
import { optionIdFor, permissionRequest, type AcpTools } from './acpEvents'
import { acpString } from './acpGuards'
import type { AcpAsk, AcpReply } from './dialect'

type ElicitationReply = { action: 'accept'; content: Record<string, string> } | { action: 'decline' }

type Elicitation =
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
  const options = oneOf.flatMap((o: unknown) => (isRecord(o) && typeof o.const === 'string' ? [{ value: o.const, label: acpString(o.title) || o.const }] : []))
  return options.length === oneOf.length ? { name, title: acpString(schema.title) || name, options } : null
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

/** `label`: what the agent is called. */
export function readElicitation(params: unknown, label: string): Elicitation {
  const message = isRecord(params) ? acpString(params.message) : ''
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
    return { kind: 'form', message, fields: properties.map(([name, value]) => ({ name, title: acpString(value.title) || name, default: acpString(value.default) })) }
  }
  const titles = properties.map(([name, value]) => `- ${acpString(value.title) || name}`).join('\n')
  return { kind: 'decline', text: `${label} asked something Apiary cannot show as a form. Answer it in your next message.\n\n${message}\n${titles}`.trim() }
}

const FORM_DECLINED = { action: 'decline' }
const DISMISSED = { action: 'cancel' }

export function questionAsk(params: unknown, label: string): AcpAsk {
  const ask = readElicitation(params, label)
  switch (ask.kind) {
    case 'decline': return { kind: 'refused', note: ask.text, result: FORM_DECLINED }
    case 'question': return {
      kind: 'question',
      request: { toolName: ASK_USER_QUESTION, description: '', input: ask.input, canAlwaysAllow: false },
      cancelled: DISMISSED,
      reply: (answer) => {
        const decision = plainAnswer(answer)
        if (decision.behavior === 'deny') return { result: FORM_DECLINED }
        const problem = answersProblem(ask.input, decision.answers)
        return problem === null ? { result: ask.answer(decision.answers ?? {}) } : { problem }
      },
    }
    case 'form': return {
      kind: 'form',
      form: { serverName: label, message: ask.message, fields: ask.fields },
      cancelled: DISMISSED,
      reply: (answer) => ({
        result: answer.action === 'accept' ? { action: 'accept', content: Object.fromEntries(ask.fields.map((f) => [f.name, answer.content[f.name] ?? f.default])) } : FORM_DECLINED,
      }),
    }
  }
}

/** Never a wider permission than the button. */
export function permissionAsk(params: unknown, label: string, tools: AcpTools): AcpAsk {
  const request = permissionRequest(params, tools)
  const chosen = (optionId: string): AcpReply => ({ result: { outcome: { outcome: 'selected', optionId } } })
  return {
    kind: 'permission',
    request,
    cancelled: { outcome: { outcome: 'cancelled' } },
    reply: (answer) => {
      if (answer.behavior === 'choose' && request.options?.filter((o) => o.id === answer.optionId).length === 1) return chosen(answer.optionId)
      const decision = plainAnswer(answer)
      const optionId = optionIdFor(params, decision)
      if (optionId !== null) return chosen(optionId)
      return { problem: `${label} offered no way to ${decision.behavior === 'allow' ? 'allow' : 'deny'} this once. Press Stop to end the turn.` }
    },
  }
}
