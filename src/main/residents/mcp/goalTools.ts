import { CHECK_BACK_ABOUT_MAX, MAX_WATCHING, isSubjectRef, type SubjectRef } from '@shared/domain/proactive'
import { isPersonsTurn } from '@shared/domain/residents'
import { DAY_NAMES } from '@shared/residentSchedule'
import { TIME_RE } from '@shared/settings/residents'
import { agentTime } from '@shared/time'
import type { CheckBack } from '@shared/domain/proactive'
import { fail, intIn, ok, text, tool, type RoutineInput, type Tool } from './toolKit'
import { OFFER, withProactive } from './withProactive'

const GOAL_DAY_MS = 86_400_000
const daysText = (days: readonly number[]): string => days.map((d) => DAY_NAMES[d] ?? '?').join(', ')

/** An ISO time string as epoch ms; NaN for anything else. */
/** The other check-backs still waiting, one line each, so a second one about the same thing is seen when it is set. */
function waitingBesides(all: readonly CheckBack[], setId: string): string[] {
  const others = all.filter((c) => c.id !== setId).sort((x, y) => x.at - y.at)
  if (others.length === 0) return []
  return [`Also waiting (${String(others.length)}); pass replaces to drop one this repeats:`, ...others.slice(0, 10).map((c) => `- ${c.id} at ${agentTime(c.at)}: ${c.about.replace(/\s+/g, ' ').slice(0, 100)}`)]
}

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
  return Number.isNaN(ms) ? 'deadline is an ISO time.' : ms > Date.now() + 365 * GOAL_DAY_MS ? 'deadline is at most a year away.' : ms
}

export const GOAL_TOOLS: Tool[] = [
  tool<{ title: string; deadline?: number; watching: SubjectRef[] }>({
    name: 'track_goal', capability: OFFER,
    description: 'Note a goal the user seems to have (inferred until they confirm it), with the pipelines, MRs or sessions it depends on (at most 20).',
    inputSchema: {
      type: 'object',
      properties: { title: { type: 'string', maxLength: 200 }, deadline: { type: 'string', description: "A time with its offset, e.g. 2026-12-16T17:30:00+10:30; one without an offset is read as the user's local time" }, watching: { type: 'array', maxItems: MAX_WATCHING, items: { type: 'object' } } },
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
  tool<{ at: number; about: string; subject?: SubjectRef; replaces?: string }>({
    name: 'remind_me_at', capability: OFFER,
    description: "Wake yourself at a time (in the future, within 7 days; give it with the user's offset, e.g. 2026-12-16T17:30:00+10:30: one without an offset is read as the user's local time) to look at something again. For something that repeats, use set_routine instead. "
      + 'The answer lists your other waiting check-backs; replaces: the id of one this takes the place of (it is dropped).',
    inputSchema: { type: 'object', properties: { at: { type: 'string' }, about: { type: 'string', maxLength: CHECK_BACK_ABOUT_MAX }, subject: { type: 'object' }, replaces: { type: 'string' } }, required: ['at', 'about'], additionalProperties: false },
    parse: (a) => {
      // `text` is what Regent wrote when it guessed the argument's name; it means the same.
      const bad = unknownKey(a, ['at', 'about', 'subject', 'text', 'replaces'])
      const about = text(a.about ?? a.text, CHECK_BACK_ABOUT_MAX)
      const at = isoMs(a.at)
      if (bad !== null) return bad
      if (about === null) return `about is 1 to ${String(CHECK_BACK_ABOUT_MAX)} characters.`
      if (Number.isNaN(at) || at <= Date.now() || at > Date.now() + 7 * GOAL_DAY_MS) return 'at is an ISO time in the future, at most 7 days away.'
      if (a.subject !== undefined && !isSubjectRef(a.subject)) return 'subject is a subject reference.'
      if (a.replaces !== undefined && text(a.replaces, 100) === null) return 'replaces is the id of a waiting check-back.'
      return { at, about, ...(a.subject === undefined ? {} : { subject: a.subject }), ...(typeof a.replaces === 'string' ? { replaces: a.replaces.trim() } : {}) }
    },
    run: (a, _c, deps) => withProactive(deps, (c) => {
      // The one that woke this turn was retired as it fired, so naming it is the common case: set the new one anyway.
      const notDropped = a.replaces !== undefined && c.dropCheckBack?.(a.replaces) === false
        ? [`${a.replaces.slice(0, 100)} was not waiting (it had already fired, or the id is wrong), so nothing was dropped.`]
        : []
      const set = c.remindAt(a.at, a.about, a.subject)
      return ok([`Check-back ${set.id} set.`, ...notDropped, ...waitingBesides(c.checkBacks?.() ?? [], set.id)].join('\n'))
    }),
  }),
  tool<RoutineInput>({
    name: 'set_routine', capability: OFFER,
    description: 'Create or change a routine: a check that repeats on the given weekdays at a local time (HH:MM), with the instructions you will follow each time. Use it whenever the person asks for something regular; it shows in Settings → Proactive → Routines. Only the person can let a routine investigate, in Settings.',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string', description: 'Only to change one of your routines' },
        name: { type: 'string', maxLength: 80 },
        days: { type: 'array', items: { type: 'integer', minimum: 0, maximum: 6 }, description: '0 = Sunday … 6 = Saturday' },
        time: { type: 'string', description: 'Local HH:MM' },
        instructions: { type: 'string', maxLength: 2000 },
      },
      required: ['name', 'days', 'time', 'instructions'], additionalProperties: false,
    },
    parse: (a) => {
      const bad = unknownKey(a, ['id', 'name', 'days', 'time', 'instructions'])
      const name = text(a.name, 80)
      const instructions = text(a.instructions, 2000)
      const id = a.id === undefined ? undefined : text(a.id, 64)
      const days = a.days
      if (bad !== null) return bad
      if (id === null) return 'id is a routine id.'
      if (name === null) return 'name is 1 to 80 characters.'
      if (!Array.isArray(days) || days.length === 0 || !days.every((d) => intIn(d, 0, 6) !== null) || new Set(days).size !== days.length) return 'days is a list of distinct weekdays, 0 (Sunday) to 6 (Saturday).'
      if (typeof a.time !== 'string' || !TIME_RE.test(a.time)) return 'time is HH:MM, from 00:00 to 23:59.'
      if (instructions === null) return 'instructions is 1 to 2000 characters.'
      return { ...(id === undefined ? {} : { id }), name, days: days as number[], time: a.time, instructions }
    },
    run: (a, call, deps) => withProactive(deps, (c) => {
      if (!isPersonsTurn(deps.residents.currentOrigin(call.residentId))) return fail('A routine is made only when the person asks for it.')
      const r = c.setRoutine(a)
      return typeof r === 'string' ? fail(r) : ok(`Routine ${r.id} saved: ${r.name}, ${daysText(r.days)} at ${r.time}.`)
    }),
  }),
  tool<Record<string, never>>({
    name: 'list_routines', capability: OFFER,
    description: 'List the routines, one per line: id, name, enabled or off, days and time.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    parse: (a) => unknownKey(a, []) ?? {},
    run: (_a, _c, deps) => withProactive(deps, (c) => ok(c.routines().map((r) => `${r.id} · ${r.name} · ${r.enabled ? 'enabled' : 'off'} · ${daysText(r.days)} ${r.time}`).join('\n') || 'No routines.')),
  }),
]
