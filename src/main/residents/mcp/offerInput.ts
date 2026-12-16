import { ACTION_GROUPS, IMPORTANCES, isOfferAction, isSubjectRef, type SubjectRef } from '@shared/domain/proactive'
import { isRecord } from '@shared/guards'

const SUBJECT_TYPES = ['session', 'routine', 'checkBack', 'goal', 'pipeline', 'job', 'schedule', 'mr'] as const
const OFFER_ACTION_KINDS = ['sendToSession', 'startSession', 'askResident', 'ciJob'] as const

const MR_EXAMPLE = "An MR is { type: 'mr', project: 'group/project', iid: 123 }."
const SUBJECT_SHAPES = `${MR_EXAMPLE} A pipeline, job or schedule is { type, project: 'group/project', id: 456 }. A session, routine, checkBack or goal is { type, id: '<id>' }.`
const ACTION_SHAPES = "sendToSession { kind, sessionId, message }, startSession { kind, folderId, message, investigate: boolean }, askResident { kind, residentId, message }, ciJob { kind, op: 'retry'|'cancel', project, jobId: number }."

/** What was received, cut short enough to quote in a refusal. */
export function shown(v: unknown): string {
  const raw = typeof v === 'string' ? `'${v}'` : JSON.stringify(v) ?? String(v)
  return raw.length > 80 ? `${raw.slice(0, 80)}…` : raw
}

const toNumber = (v: unknown): unknown => (typeof v === 'string' && /^\d{1,15}$/.test(v) ? Number(v) : v)
const MR_REF_TEXT = /^(.+?)[!:](\d+)$/

/** Splits 'group/project!123' (or ':123') into project and iid. */
function mrRef(v: unknown): { project: string; iid: number } | null {
  const m = typeof v === 'string' ? MR_REF_TEXT.exec(v) : null
  return m === null ? null : { project: m[1]!, iid: Number(m[2]) }
}

/** The near misses of a subject made exact; anything else is returned as it came. */
export function normaliseSubject(v: unknown): unknown {
  if (!isRecord(v)) return v
  const type = v.type === 'merge_request' ? 'mr' : v.type
  if (type === undefined && typeof v.ref === 'string') {
    const ref = mrRef(v.ref)
    return ref === null ? v : { type: 'mr', ...ref }
  }
  if (type === 'mr') {
    const fromRef = v.project === undefined ? mrRef(v.id ?? v.iid) : null
    if (fromRef !== null) return { type: 'mr', ...fromRef }
    return { type: 'mr', project: v.project, iid: toNumber(v.iid ?? v.id) }
  }
  if (type === 'pipeline' || type === 'job' || type === 'schedule') return { type, project: v.project, id: toNumber(v.id) }
  return { ...v, type }
}

function subjectRefusal(v: unknown): string {
  if (!isRecord(v)) return `subject ${shown(v)} is not an object. ${SUBJECT_SHAPES}`
  if (!(SUBJECT_TYPES as readonly unknown[]).includes(v.type)) return `subject.type ${shown(v.type)} is not one of ${SUBJECT_TYPES.join(', ')}. ${MR_EXAMPLE}`
  return `subject ${shown(v)} is missing or has a wrong field for type '${String(v.type)}'. ${SUBJECT_SHAPES}`
}

export function parseSubject(v: unknown): SubjectRef | string {
  const n = normaliseSubject(v)
  return isSubjectRef(n) ? n : subjectRefusal(v)
}

export const groupRefusal = (v: unknown): string => `group ${shown(v)} is not one of ${ACTION_GROUPS.join(', ')}.`
export const importanceRefusal = (v: unknown): string => `importance ${shown(v)} is not one of ${IMPORTANCES.join(', ')}.`

export function choicesRefusal(v: unknown): string | null {
  if (!Array.isArray(v) || v.length < 1 || v.length > 3) return `choices ${shown(v)} must be a list of 1 to 3 actions: ${ACTION_SHAPES}`
  const bad = v.findIndex((c) => !isOfferAction(c))
  if (bad < 0) return null
  const c: unknown = v[bad]
  const kind = isRecord(c) ? c.kind : undefined
  const why = (OFFER_ACTION_KINDS as readonly unknown[]).includes(kind) ? `has a missing or wrong field for kind '${String(kind)}'` : `kind ${shown(kind)} is not one of ${OFFER_ACTION_KINDS.join(', ')}`
  return `choices[${String(bad)}] ${shown(c)} ${why}. ${ACTION_SHAPES}`
}

const STR = { type: 'string' }
const subjectOf = (type: string, props: Record<string, unknown>, required: string[]) => ({
  type: 'object', properties: { type: { const: type }, ...props }, required: ['type', ...required], additionalProperties: false,
})
const ID200 = { type: 'string', minLength: 1, maxLength: 200 }
const PROJECT_SCHEMA = { type: 'string', minLength: 1, maxLength: 300, description: "'group/project'" }

export const SUBJECT_SCHEMA = {
  oneOf: [
    subjectOf('session', { id: ID200 }, ['id']),
    subjectOf('routine', { id: ID200 }, ['id']),
    subjectOf('checkBack', { id: ID200 }, ['id']),
    subjectOf('goal', { id: ID200 }, ['id']),
    subjectOf('pipeline', { project: PROJECT_SCHEMA, id: { type: 'number' } }, ['project', 'id']),
    subjectOf('job', { project: PROJECT_SCHEMA, id: { type: 'number' } }, ['project', 'id']),
    subjectOf('schedule', { project: PROJECT_SCHEMA, id: { type: 'number' } }, ['project', 'id']),
    subjectOf('mr', { project: PROJECT_SCHEMA, iid: { type: 'number' } }, ['project', 'iid']),
  ],
}

const action = (kind: string, props: Record<string, unknown>) => ({
  type: 'object', properties: { kind: { const: kind }, ...props }, required: ['kind', ...Object.keys(props)], additionalProperties: false,
})
const MESSAGE = { type: 'string', maxLength: 8000 }
export const CHOICE_SCHEMA = {
  oneOf: [
    action('sendToSession', { sessionId: ID200, message: MESSAGE }),
    action('startSession', { folderId: ID200, message: MESSAGE, investigate: { type: 'boolean' } }),
    action('askResident', { residentId: ID200, message: MESSAGE }),
    action('ciJob', { op: { enum: ['retry', 'cancel'] }, project: PROJECT_SCHEMA, jobId: { type: 'number' } }),
  ],
}

export const OFFER_EXAMPLE = {
  group: 'mrViaSession', importance: 'important', subject: { type: 'mr', project: 'group/project', iid: 123 },
  summary: 'MR !123 has a conflict', why: 'The target moved and the MR no longer merges.',
  choices: [{ kind: 'sendToSession', sessionId: '<session id>', message: 'Rebase onto main and resolve the conflict.' }],
}

export const OFFER_SCHEMA = {
  type: 'object',
  properties: {
    group: { enum: ACTION_GROUPS }, importance: { enum: IMPORTANCES }, subject: SUBJECT_SCHEMA,
    summary: { type: 'string', minLength: 1, maxLength: 200 }, why: { type: 'string', minLength: 1, maxLength: 600 },
    choices: { type: 'array', minItems: 1, maxItems: 3, items: CHOICE_SCHEMA },
    goalId: STR, signalIds: { type: 'array', items: STR },
  },
  required: ['group', 'importance', 'subject', 'summary', 'why', 'choices'],
}
