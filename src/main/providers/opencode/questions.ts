/** `elicitation/create`: a form OpenCode asks the person to fill in, as a card with choices or as text fields. Pure. */
import { ASK_USER_QUESTION, answersProblem, joinLabels, type AskInput } from '@shared/askQuestion'
import { isRecord } from '@shared/guards'
import { plainAnswer } from '@shared/permissionOptions'
import type { AcpAsk, AcpReply } from '../acp/dialect'
import { chooseOneFor } from '../program/words'
import { openCodeText } from './fields'

type Value = string | number | boolean | string[]

const QUESTION_DECLINED = { action: 'decline' } as const
/** The turn is being stopped. */
const QUESTION_CANCELLED = { action: 'cancel' } as const

const CUSTOM_KEY = '_custom'
/** What a card can hold (`isAskInput`). */
const CARD = { questions: 4, options: 4 }

interface Option { value: string; label: string }
interface Field {
  key: string
  type: 'text' | 'number' | 'integer' | 'boolean' | 'one' | 'many'
  title: string
  options: Option[]
  /** The person may type an answer of their own, which goes back under a key beside this one. */
  custom: boolean
  required: boolean
  before: string
}

const YES_OR_NO: Option[] = [{ value: 'true', label: 'Yes' }, { value: 'false', label: 'No' }]

/** Null unless every entry is a choice; two that read the same are told apart by their value. */
function optionsIn(list: unknown): Option[] | null {
  if (!Array.isArray(list) || list.length === 0) return null
  const options = list.flatMap((o: unknown): Option[] => (isRecord(o) && typeof o.const === 'string' ? [{ value: o.const, label: openCodeText(o.title) || o.const }] : []))
  if (options.length < list.length) return null
  return options.map((o) => (options.filter((other) => other.label === o.label).length > 1 ? { ...o, label: `${o.label} (${o.value})` } : o))
}

function fieldKind(schema: Record<string, unknown>): Pick<Field, 'type' | 'options'> | null {
  if (schema.enum !== undefined) return null
  switch (schema.type) {
    case 'string': {
      if (schema.oneOf === undefined) return { type: 'text', options: [] }
      const options = optionsIn(schema.oneOf)
      return options === null ? null : { type: 'one', options }
    }
    case 'array': {
      const options = optionsIn(isRecord(schema.items) ? schema.items.anyOf : null)
      return options === null ? null : { type: 'many', options }
    }
    case 'boolean': return { type: 'boolean', options: YES_OR_NO }
    case 'number':
    case 'integer': return { type: schema.type, options: [] }
    default: return null
  }
}

/** Null when any part of the form is of a kind Apiary does not know: half a form is not asked. */
function fieldsOf(schema: unknown, message: string): Field[] | null {
  if (!isRecord(schema) || !isRecord(schema.properties)) return null
  const { properties } = schema
  const required = Array.isArray(schema.required) ? schema.required : []
  const isCustom = (key: string): boolean => key.endsWith(CUSTOM_KEY) && Object.hasOwn(properties, key.slice(0, -CUSTOM_KEY.length))
  const asked = Object.entries(properties).filter(([key]) => !isCustom(key))
  const fields = asked.flatMap(([key, sent]): Field[] => {
    const kind = isRecord(sent) ? fieldKind(sent) : null
    if (kind === null || !isRecord(sent)) return []
    const before = sent.default
    return [{
      ...kind, key, custom: Object.hasOwn(properties, `${key}${CUSTOM_KEY}`), required: required.includes(key),
      title: openCodeText(sent.title) || (asked.length === 1 ? message : '') || key,
      before: ['string', 'number', 'boolean'].includes(typeof before) ? String(before) : '',
    }]
  })
  return fields.length === asked.length && fields.length > 0 ? fields : null
}

type Read = { key: string; value: Value } | { problem: string }

/** The labels a card's answer holds, which come joined and may have commas of their own. */
function labelsIn(options: readonly Option[], answer: string): Option[] | null {
  for (let picked = 1; picked < 2 ** options.length; picked += 1) {
    const some = options.filter((_, i) => Math.floor(picked / 2 ** i) % 2 === 1)
    if (joinLabels(some.map((o) => o.label)) === answer) return some
  }
  return null
}

/** `answer` as the value OpenCode's schema asks for, never bent to fit it. */
function valueOf(field: Field, answer: string): Read {
  const { key, type, options, custom, title } = field
  const own: Read = custom ? { key: `${key}${CUSTOM_KEY}`, value: answer } : { problem: chooseOneFor(title) }
  const same = (o: Option): boolean => o.label === answer || o.value === answer
  switch (type) {
    case 'text': return { key, value: answer }
    case 'one': {
      const option = options.find(same)
      return option === undefined ? own : { key, value: option.value }
    }
    case 'boolean': {
      const option = options.find((o) => o.label.toLowerCase() === answer.toLowerCase() || o.value === answer.toLowerCase())
      return option === undefined ? { problem: `Answer "${title}" with yes or no` } : { key, value: option.value === 'true' }
    }
    case 'many': {
      const some = labelsIn(options, answer)
      if (some !== null) return { key, value: some.map((o) => o.value) }
      return options.some((o) => answer.startsWith(joinLabels([o.label, '']))) ? { problem: `Pick from the answers to "${title}" or type your own, not both` } : own
    }
    case 'number':
    case 'integer': {
      const value = Number(answer)
      return Number.isFinite(value) && (type === 'number' || Number.isInteger(value)) ? { key, value } : { problem: `"${title}" needs a ${type === 'integer' ? 'whole ' : ''}number` }
    }
  }
}

function accepted(fields: readonly Field[], answerTo: (field: Field) => string): AcpReply {
  const content: Record<string, Value> = {}
  for (const field of fields) {
    const answer = answerTo(field).trim()
    if (answer === '') {
      if (field.required) return { problem: `"${field.title}" needs an answer` }
      continue
    }
    const read = valueOf(field, answer)
    if ('problem' in read) return read
    content[read.key] = read.value
  }
  return { result: { action: 'accept', content } }
}

function choiceCard(fields: readonly Field[], message: string): AcpAsk {
  // The answers come back keyed by question text, so no two may read the same.
  const asked = fields.map((f, i) => ({ ...f, question: fields.some((o, at) => o.title === f.title && at < i) ? `${f.title} (${String(i + 1)})` : f.title }))
  const input: AskInput = {
    questions: asked.map((f) => ({ question: f.question, header: '', multiSelect: f.type === 'many', options: f.options.map(({ label }) => ({ label, description: '' })) })),
  }
  const isWhole = asked.length === 1 && asked[0]?.title === message
  return {
    kind: 'question',
    request: { toolName: ASK_USER_QUESTION, description: isWhole ? '' : message, input, canAlwaysAllow: false },
    cancelled: QUESTION_CANCELLED,
    reply: (answer) => {
      const decision = plainAnswer(answer)
      if (decision.behavior === 'deny') return { result: QUESTION_DECLINED }
      const { answers } = decision
      const problem = answersProblem(input, answers)
      if (problem !== null) return { problem }
      return accepted(fields, (field) => answers?.[asked[fields.indexOf(field)]?.question ?? ''] ?? '')
    },
  }
}

/** What a text field must say beside its title for the person to know what may go in it. */
function hintOf({ type, options, custom }: Field): string {
  switch (type) {
    case 'number': return ' (a number)'
    case 'integer': return ' (a whole number)'
    case 'boolean': return ' (yes or no)'
    case 'text': return ''
    case 'one':
    case 'many': return ` (${joinLabels(options.map((o) => o.label))}${custom ? ', or your own' : ''})`
  }
}

/** One that cannot be shown is declined, so that the turn goes on. */
export function openCodeQuestion(params: unknown): AcpAsk {
  const sent = isRecord(params) ? params : {}
  const message = openCodeText(sent.message)
  const fields = sent.mode === 'form' ? fieldsOf(sent.requestedSchema, message) : null
  const fitsCard = (f: Field): boolean => f.options.length >= 2 && f.options.length <= CARD.options
  if (fields !== null && fields.length <= CARD.questions && fields.every(fitsCard)) return choiceCard(fields, message)
  if (fields === null || fields.some((f) => f.type === 'many')) {
    const titles = (fields ?? []).map((f) => `- ${f.title}${hintOf(f)}`).join('\n')
    return { kind: 'refused', note: `OpenCode asked something Apiary cannot show. Answer it in your next message.\n\n${message}\n${titles}`.trim(), result: QUESTION_DECLINED }
  }
  return {
    kind: 'form',
    form: { serverName: 'OpenCode', message, fields: fields.map((f) => ({ name: f.key, title: `${f.title}${hintOf(f)}`, default: f.before })) },
    cancelled: QUESTION_CANCELLED,
    reply: (answer) => (answer.action === 'decline' ? { result: QUESTION_DECLINED } : accepted(fields, (f) => answer.content[f.key] ?? f.before)),
  }
}
