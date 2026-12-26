/** What Codex, or an MCP server through it, asks the person to answer: choices, or a form of text fields. Pure. */
import { ASK_USER_QUESTION, answersProblem, isAskInput, type AskInput } from '@shared/askQuestion'
import type { ChatElicitationField } from '@shared/domain/chat'
import { isRecord } from '@shared/guards'
import { chooseOneFor } from '../program/words'
import { permission, type CodexAsk, type Reply } from './approvals'
import { codexRecords, codexText } from './fields'

type Params = Record<string, unknown>

/** A field any text answers: one with choices or a format would be answered wrongly by free text. */
const isFreeText = (schema: unknown): schema is Params =>
  isRecord(schema) && schema.type === 'string' && ['enum', 'oneOf', 'anyOf', 'const', 'format', 'pattern'].every((key) => schema[key] === undefined)

/** An MCP server's request (`mcpServer/elicitation/request`), which is also how its tools ask leave. */
export function elicitation(params: Params): CodexAsk {
  const server = codexText(params.serverName) || 'An MCP server'
  const message = codexText(params.message)
  const answered = (action: string, content: unknown = null): unknown => ({ action, content, _meta: null })
  const cannot = (what: string): CodexAsk => ({ kind: 'refused', note: `${server} asked for ${what}, which Apiary cannot show, so it was declined.\n\n${message}`.trim(), result: answered('decline') })
  if (params.mode !== 'form') return cannot(params.mode === 'url' ? 'a web page to be opened' : 'something')
  const schema = isRecord(params.requestedSchema) ? params.requestedSchema : null
  if (schema === null || (schema.properties !== undefined && !isRecord(schema.properties))) return cannot('something')
  const fields = Object.entries(schema.properties ?? {}).map(([name, field]) => ({ name, field }))
  if (fields.length === 0) {
    return permission({ toolName: `mcp__${server}`, description: message, input: {} }, [
      { id: 'accept', kind: 'allow-once', label: 'Allow once', result: answered('accept', {}) },
      { id: 'decline', kind: 'reject-once', label: 'Deny', result: answered('decline') },
    ], answered('cancel'))
  }
  const shown = fields.flatMap(({ name, field }): ChatElicitationField[] => (isFreeText(field) ? [{ name, title: codexText(field.title) || name, default: codexText(field.default) }] : []))
  if (shown.length < fields.length) return cannot('more than text')
  const required = Array.isArray(schema.required) ? schema.required : []
  return {
    kind: 'form',
    form: { serverName: server, message, fields: shown },
    reply: (answer) => {
      if (answer.action === 'decline') return answered('decline')
      const given = shown.map(({ name, default: before }) => [name, answer.content[name] ?? before] as const)
      return answered('accept', Object.fromEntries(given.filter(([name, value]) => value !== '' || required.includes(name))))
    },
    onStop: answered('cancel'),
  }
}

interface Question { id: string; text: string; options: { label: string; description: string }[]; other: boolean }

function questionsIn(params: Params): Question[] {
  const asked = codexRecords(params.questions)
  return asked.map((q, i) => {
    const text = codexText(q.question) || codexText(q.header)
    // The answers come back keyed by the question's text, so no two may read the same.
    const twin = asked.findIndex((o) => (codexText(o.question) || codexText(o.header)) === text) !== i
    return {
      id: codexText(q.id), text: twin ? `${text} (${String(i + 1)})` : text, other: q.isOther === true,
      options: codexRecords(q.options).map((o) => ({ label: codexText(o.label), description: codexText(o.description) })),
    }
  })
}

const answersById = (given: readonly (readonly [id: string, answer: string])[]): unknown =>
  ({ answers: Object.fromEntries(given.map(([id, answer]) => [id, { answers: [answer] }])) })

function choiceReply(input: AskInput, questions: readonly Question[], answers: Record<string, string> | undefined): Reply {
  const problem = answersProblem(input, answers)
  if (problem !== null || answers === undefined) return { problem: problem ?? 'A question needs an answer' }
  const own = questions.find((q) => !q.other && !q.options.some((o) => o.label === answers[q.text]))
  if (own !== undefined) return { problem: chooseOneFor(own.text) }
  return { result: answersById(questions.map((q) => [q.id, answers[q.text] ?? ''])) }
}

/** The model's own questions (`item/tool/requestUserInput`). */
export function userQuestions(params: Params): CodexAsk {
  const questions = questionsIn(params)
  const nothing = { answers: {} }
  const refusal = (why: string): CodexAsk => ({ kind: 'refused', note: `Codex asked ${why}. Answer it in your next message.\n\n${questions.map((q) => `- ${q.text}`).join('\n')}`.trim(), result: nothing })
  if (codexRecords(params.questions).some((q) => q.isSecret === true)) return refusal('for a secret, which Apiary does not take')
  if (questions.length === 0 || questions.some((q) => q.id === '' || q.text === '')) return refusal('something Apiary cannot show')
  const input = { questions: questions.map((q) => ({ question: q.text, header: '', multiSelect: false, options: q.options })) }
  if (isAskInput(input)) {
    return {
      kind: 'question',
      request: { toolName: ASK_USER_QUESTION, description: '', input, canAlwaysAllow: false },
      reply: (decision) => (decision.behavior === 'deny' ? { result: nothing } : choiceReply(input, questions, decision.answers)),
      onStop: nothing,
    }
  }
  if (questions.some((q) => q.options.length > 0 && !q.other)) return refusal('something Apiary cannot show as a choice')
  const fields = questions.map((q) => ({ name: q.id, title: q.options.length === 0 ? q.text : `${q.text} (${q.options.map((o) => o.label).join(', ')})`, default: '' }))
  return {
    kind: 'form',
    form: { serverName: 'Codex', message: '', fields },
    reply: (answer) => (answer.action === 'decline' ? nothing : answersById(fields.flatMap(({ name }) => { const text = answer.content[name] ?? ''; return text === '' ? [] : [[name, text] as const] }))),
    onStop: nothing,
  }
}
