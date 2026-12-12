import { isSubjectRef, type SubjectRef } from '@shared/domain/proactive'
import { fail, ok, text, tool, type Tool } from './toolKit'
import { withProactive } from './withProactive'

const OFFER = 'proactive.offer' as const
const MAX_WATCHING = 20
const DAY = 86_400_000

/** An ISO time string as epoch ms; NaN for anything else. */
const isoMs = (v: unknown): number => (typeof v === 'string' ? Date.parse(v) : Number.NaN)

/** A sentence naming the first key outside `allowed`, or null. */
function unknownKey(a: Record<string, unknown>, allowed: readonly string[]): string | null {
  const extra = Object.keys(a).find((k) => !allowed.includes(k))
  return extra === undefined ? null : `Unknown argument ${extra.slice(0, 40)}; this tool takes ${allowed.join(', ')}.`
}

function subjects(v: unknown): SubjectRef[] | string {
  const list = v === undefined ? [] : v
  if (!Array.isArray(list) || !list.every(isSubjectRef)) return 'watching is a list of subjects ({ type, id } or project and id).'
  return list.length > MAX_WATCHING ? `watching holds at most ${String(MAX_WATCHING)} subjects.` : list
}

/** A deadline at most a year ahead; a past one is allowed (a goal can be overdue). */
function deadlineOf(v: unknown): number | string {
  const ms = isoMs(v)
  return Number.isNaN(ms) ? 'deadline is an ISO time.' : ms > Date.now() + 365 * DAY ? 'deadline is at most a year away.' : ms
}

export const GOAL_TOOLS: Tool[] = [
  tool<{ title: string; deadline?: number; watching: SubjectRef[] }>({
    name: 'track_goal', capability: OFFER,
    description: 'Note a goal the user seems to have (inferred until they confirm it), with the pipelines, MRs or sessions it depends on (at most 20).',
    inputSchema: {
      type: 'object',
      properties: { title: { type: 'string', maxLength: 200 }, deadline: { type: 'string', description: 'ISO time' }, watching: { type: 'array', maxItems: MAX_WATCHING, items: { type: 'object' } } },
      required: ['title'], additionalProperties: false,
    },
    parse: (a) => {
      const bad = unknownKey(a, ['title', 'deadline', 'watching'])
      const title = text(a.title, 200)
      const watching = subjects(a.watching)
      const deadline = a.deadline === undefined ? undefined : deadlineOf(a.deadline)
      if (bad !== null) return bad
      if (title === null) return 'title is 1 to 200 characters.'
      if (typeof watching === 'string') return watching
      if (typeof deadline === 'string') return deadline
      return { title, watching, ...(deadline === undefined ? {} : { deadline }) }
    },
    run: (a, _c, deps) => withProactive(deps, (c) => {
      const g = c.goals.track({ title: a.title, sources: [], watching: a.watching, inferred: true, ...(a.deadline === undefined ? {} : { deadline: a.deadline }) })
      return ok(`Tracking goal ${g.id} (${g.status}).`)
    }),
  }),
  tool<{ id: string; title?: string; deadline?: number | null; status?: 'done' }>({
    name: 'update_goal', capability: OFFER,
    description: 'Rename a goal, move its deadline (null clears it) or mark it done. Only the user confirms or dismisses a goal.',
    inputSchema: {
      type: 'object',
      properties: { id: { type: 'string' }, title: { type: 'string', maxLength: 200 }, deadline: { type: ['string', 'null'] }, status: { type: 'string', enum: ['done'] } },
      required: ['id'], additionalProperties: false,
    },
    parse: (a) => {
      const bad = unknownKey(a, ['id', 'title', 'deadline', 'status'])
      const id = text(a.id, 64)
      const title = a.title === undefined ? undefined : text(a.title, 200)
      const deadline = a.deadline === undefined || a.deadline === null ? a.deadline : deadlineOf(a.deadline)
      if (bad !== null) return bad
      if (id === null) return 'id is a goal id.'
      if (title === null) return 'title is 1 to 200 characters.'
      if (a.status !== undefined && a.status !== 'done') return 'Only the user confirms or dismisses a goal; you may set status done.'
      if (typeof deadline === 'string') return deadline
      return { id, ...(title === undefined ? {} : { title }), ...(deadline === undefined ? {} : { deadline }), ...(a.status === undefined ? {} : { status: 'done' as const }) }
    },
    run: (a, _c, deps) => withProactive(deps, (c) => {
      const { id, ...patch } = a
      const r = c.goals.update(id, patch)
      return typeof r === 'string' ? fail(r) : ok(`Updated goal ${r.id}.`)
    }),
  }),
  tool<{ goalId: string; subject: SubjectRef }>({
    name: 'watch_item', capability: OFFER,
    description: 'Add a pipeline, MR or session to a goal so Regent watches it.',
    inputSchema: { type: 'object', properties: { goalId: { type: 'string' }, subject: { type: 'object' } }, required: ['goalId', 'subject'], additionalProperties: false },
    parse: (a) => {
      const bad = unknownKey(a, ['goalId', 'subject'])
      const goalId = text(a.goalId, 64)
      if (bad !== null) return bad
      return goalId === null || !isSubjectRef(a.subject) ? 'goalId and a subject are required.' : { goalId, subject: a.subject }
    },
    run: (a, _c, deps) => withProactive(deps, (c) => {
      const r = c.goals.watch(a.goalId, a.subject)
      return typeof r === 'string' ? fail(r) : ok(`Watching for goal ${r.id}.`)
    }),
  }),
  tool<{ at: number; about: string; subject?: SubjectRef }>({
    name: 'remind_me_at', capability: OFFER,
    description: 'Wake yourself at an ISO time (in the future, within 7 days) to look at something again.',
    inputSchema: { type: 'object', properties: { at: { type: 'string' }, about: { type: 'string', maxLength: 300 }, subject: { type: 'object' } }, required: ['at', 'about'], additionalProperties: false },
    parse: (a) => {
      const bad = unknownKey(a, ['at', 'about', 'subject'])
      const about = text(a.about, 300)
      const at = isoMs(a.at)
      if (bad !== null) return bad
      if (about === null) return 'about is 1 to 300 characters.'
      if (Number.isNaN(at) || at <= Date.now() || at > Date.now() + 7 * DAY) return 'at is an ISO time in the future, at most 7 days away.'
      if (a.subject !== undefined && !isSubjectRef(a.subject)) return 'subject is a subject reference.'
      return { at, about, ...(a.subject === undefined ? {} : { subject: a.subject }) }
    },
    run: (a, _c, deps) => withProactive(deps, (c) => ok(`Check-back ${c.remindAt(a.at, a.about, a.subject).id} set.`)),
  }),
]
