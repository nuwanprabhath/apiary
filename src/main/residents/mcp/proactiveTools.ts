import { errorMessage } from '@shared/errors'
import { GITLAB_PROJECT_SEGMENT, IMPORTANCES, isActionGroup, isOfferAction, isSubjectRef, type NewOfferInput, type OfferAction, type SubjectRef } from '@shared/domain/proactive'
import { isOneOf } from '@shared/guards'
import { fail, ok, reportSpent, text, tool, type ProactiveControl, type Tool, type ToolDeps, type ToolResult } from './toolKit'

const OFF = 'Proactive mode is off. Nothing was done.'
const OFFER = 'proactive.offer' as const

/** An ISO time string as epoch ms; NaN for anything else. */
const isoMs = (v: unknown): number => (typeof v === 'string' ? Date.parse(v) : Number.NaN)

/** Runs `body` with the proactive control, or says the mode is off. A throw becomes an error result. */
async function withProactive(deps: ToolDeps, body: (c: ProactiveControl) => Promise<ToolResult> | ToolResult): Promise<ToolResult> {
  const control = deps.proactive?.() ?? null
  if (control === null) return fail(OFF)
  try {
    return await body(control)
  } catch (e) {
    return fail(errorMessage(e).slice(0, 300))
  }
}

/** The only GitLab reads `gitlab_read` makes: each is a GET of one of these shapes. */
const SEG = GITLAB_PROJECT_SEGMENT
const READ_SHAPES: readonly RegExp[] = [
  `/projects/${SEG}/pipelines`,
  `/projects/${SEG}/pipelines/\\d+/jobs`,
  `/projects/${SEG}/jobs/\\d+`,
  `/projects/${SEG}/pipeline_schedules/\\d+/pipelines`,
  `/projects/${SEG}/runners`,
  `/projects/${SEG}/merge_requests/\\d+`,
].map((p) => new RegExp(`^${p}(\\?[A-Za-z0-9_=&.%,-]*)?$`))

const isAllowedReadPath = (path: string): boolean => !path.includes('..') && !/%2e/i.test(path) && !/%(?![0-9A-Fa-f]{2})/.test(path) && READ_SHAPES.some((re) => re.test(path))

function parseOffer(a: Record<string, unknown>): NewOfferInput | string {
  const summary = text(a.summary, 200)
  const why = text(a.why, 600)
  if (!isActionGroup(a.group)) return 'group is one of nudgeSession, investigate, ciWrite, mrViaSession, startWork.'
  if (!isOneOf(IMPORTANCES, a.importance)) return 'importance is minor, important or urgent.'
  if (!isSubjectRef(a.subject)) return 'subject is { type, id } (or project and id) of what this is about.'
  if (summary === null) return 'summary is 1 to 200 characters.'
  if (why === null) return 'why is 1 to 600 characters.'
  const choices = a.choices
  if (!Array.isArray(choices) || choices.length < 1 || choices.length > 3 || !choices.every(isOfferAction)) return 'choices is 1 to 3 valid actions.'
  const goalId = a.goalId === undefined ? undefined : text(a.goalId, 64)
  if (goalId === null) return 'goalId is a goal id.'
  const signals = a.signalIds === undefined ? [] : a.signalIds
  if (!Array.isArray(signals) || !signals.every((s) => typeof s === 'string' && s.length <= 64)) return 'signalIds is a list of signal ids.'
  return { group: a.group, importance: a.importance, subject: a.subject, summary, why, choices, signalIds: signals as string[], ...(goalId === undefined ? {} : { goalId }) }
}

interface CiArgs { op: 'retry' | 'cancel'; project: string; jobId: number; offerId: string | null }

export const PROACTIVE_TOOLS: Tool[] = [
  tool<NewOfferInput>({
    name: 'offer', capability: OFFER,
    description: 'Offer the user a next step. Give 1 to 3 choices (yes means the first); the offer waits for their answer, and an approved one runs once. Never act on your own without an approved offer.',
    inputSchema: {
      type: 'object',
      properties: {
        group: { type: 'string' }, importance: { type: 'string' }, subject: { type: 'object' },
        summary: { type: 'string', maxLength: 200 }, why: { type: 'string', maxLength: 600 },
        choices: { type: 'array', minItems: 1, maxItems: 3, items: { type: 'object' } },
        goalId: { type: 'string' }, signalIds: { type: 'array', items: { type: 'string' } },
      },
      required: ['group', 'importance', 'subject', 'summary', 'why', 'choices'],
    },
    parse: parseOffer,
    run: (a, _c, deps) => withProactive(deps, (c) => ok(`Offered ${c.offer(a).id}.`)),
  }),
  tool<{ offerId: string; text: string }>({
    name: 'report_offer', capability: OFFER,
    description: 'Tell the user (on the offer) what came of an approved offer.',
    inputSchema: { type: 'object', properties: { offerId: { type: 'string' }, text: { type: 'string', maxLength: 1000 } }, required: ['offerId', 'text'] },
    parse: (a) => {
      const offerId = text(a.offerId, 64)
      const body = text(a.text, 1000)
      return offerId === null || body === null ? 'offerId and text (1 to 1000 characters) are required.' : { offerId, text: body }
    },
    run: (a, _c, deps) => withProactive(deps, (c) => {
      const said = c.report(a.offerId, a.text)
      return /^There is no offer/.test(said) ? fail(said) : ok(said)
    }),
  }),
  tool<Record<string, never>>({
    name: 'list_offers', capability: OFFER,
    description: 'The open offers and those of the last day, one line each.',
    inputSchema: { type: 'object', properties: {} },
    parse: () => ({}),
    run: (_a, _c, deps) => withProactive(deps, (c) => {
      const offers = c.list()
      return ok(offers.length === 0 ? 'No offers.' : offers.map((o) => `- ${o.id} · ${o.state} · ${o.importance} · ${o.summary}`).join('\n'))
    }),
  }),
  tool<CiArgs>({
    name: 'ci_job', capability: 'gitlab.ci',
    description: 'Retry or cancel one CI job. Asked by the user, it shows them a card and runs on Allow. On your own it needs an approved offer (offerId) or a rule.',
    inputSchema: {
      type: 'object',
      properties: { op: { type: 'string', enum: ['retry', 'cancel'] }, project: { type: 'string' }, jobId: { type: 'integer' }, offerId: { type: 'string' } },
      required: ['op', 'project', 'jobId'],
    },
    parse: (a) => {
      const project = text(a.project, 300)
      const offerId = a.offerId === undefined ? null : text(a.offerId, 64)
      if (a.op !== 'retry' && a.op !== 'cancel') return 'op is retry or cancel.'
      if (project === null || typeof a.jobId !== 'number' || !Number.isInteger(a.jobId) || a.jobId < 1) return 'project and jobId are required.'
      return a.offerId !== undefined && offerId === null ? 'offerId is an offer id.' : { op: a.op, project, jobId: a.jobId, offerId }
    },
    run: (a, _c, deps) => withProactive(deps, async (c) => {
      const action: OfferAction = { kind: 'ciJob', op: a.op, project: a.project, jobId: a.jobId }
      const origin = c.turnOrigin()
      const gate = c.gate({ action, offerId: a.offerId, origin })
      if (!gate.ok) return fail(gate.why)
      const spent = gate.offerId
      try {
        const done = await c.ciCard(a.op, a.project, a.jobId, spent !== null)
        reportSpent(c, spent, done !== null, done ?? 'the user said no.')
        return ok(done ?? 'The user said no. Nothing was done.')
      } catch (e) {
        reportSpent(c, spent, false, errorMessage(e))
        throw e
      }
    }),
  }),
  tool<{ path: string }>({
    name: 'gitlab_read', capability: 'gitlab.read',
    description: 'Read GitLab (GET only): /projects/:id/pipelines, /projects/:id/pipelines/:id/jobs, /projects/:id/jobs/:id, /projects/:id/pipeline_schedules/:id/pipelines, /projects/:id/runners, /projects/:id/merge_requests/:iid. Nothing else.',
    inputSchema: { type: 'object', properties: { path: { type: 'string' } }, required: ['path'], additionalProperties: false },
    parse: (a) => {
      if (Object.keys(a).some((k) => k !== 'path')) return 'gitlab_read takes only a path; it never sends a method or flags.'
      const path = text(a.path, 500)
      return path !== null && isAllowedReadPath(path) ? { path } : 'That path is not one gitlab_read may read.'
    },
    run: (a, _c, deps) => withProactive(deps, async (c) => ok(await c.gitlabRead(a.path))),
  }),
  tool<{ title: string; deadline?: number; watching: SubjectRef[] }>({
    name: 'track_goal', capability: OFFER,
    description: 'Note a goal the user seems to have (inferred until they confirm it), with the pipelines, MRs or sessions it depends on.',
    inputSchema: {
      type: 'object',
      properties: { title: { type: 'string', maxLength: 200 }, deadline: { type: 'string', description: 'ISO time' }, watching: { type: 'array', items: { type: 'object' } } },
      required: ['title'],
    },
    parse: (a) => {
      const title = text(a.title, 200)
      const watching = a.watching === undefined ? [] : a.watching
      if (title === null) return 'title is 1 to 200 characters.'
      if (!Array.isArray(watching) || !watching.every(isSubjectRef)) return 'watching is a list of subjects ({ type, id } or project and id).'
      const deadline = a.deadline === undefined ? undefined : isoMs(a.deadline)
      if (deadline !== undefined && Number.isNaN(deadline)) return 'deadline is an ISO time.'
      return { title, watching, ...(deadline === undefined ? {} : { deadline }) }
    },
    run: (a, _c, deps) => withProactive(deps, (c) => ok(`Tracking goal ${c.goals.track({ title: a.title, sources: [], watching: a.watching, inferred: true, ...(a.deadline === undefined ? {} : { deadline: a.deadline }) }).id}.`)),
  }),
  tool<{ id: string; title?: string; deadline?: number | null; status?: 'done' }>({
    name: 'update_goal', capability: OFFER,
    description: 'Rename a goal, move its deadline (null clears it) or mark it done. Only the user confirms or dismisses a goal.',
    inputSchema: { type: 'object', properties: { id: { type: 'string' }, title: { type: 'string', maxLength: 200 }, deadline: { type: ['string', 'null'] }, status: { type: 'string', enum: ['done'] } }, required: ['id'] },
    parse: (a) => {
      const id = text(a.id, 64)
      const title = a.title === undefined ? undefined : text(a.title, 200)
      if (id === null) return 'id is a goal id.'
      if (title === null) return 'title is 1 to 200 characters.'
      if (a.status !== undefined && a.status !== 'done') return 'Only the user confirms or dismisses a goal; you may set status done.'
      const deadline = a.deadline === undefined || a.deadline === null ? a.deadline : isoMs(a.deadline)
      if (typeof deadline === 'number' && Number.isNaN(deadline)) return 'deadline is an ISO time or null.'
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
    inputSchema: { type: 'object', properties: { goalId: { type: 'string' }, subject: { type: 'object' } }, required: ['goalId', 'subject'] },
    parse: (a) => {
      const goalId = text(a.goalId, 64)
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
    inputSchema: { type: 'object', properties: { at: { type: 'string' }, about: { type: 'string', maxLength: 300 }, subject: { type: 'object' } }, required: ['at', 'about'] },
    parse: (a) => {
      const about = text(a.about, 300)
      const at = isoMs(a.at)
      if (about === null) return 'about is 1 to 300 characters.'
      if (Number.isNaN(at) || at <= Date.now() || at > Date.now() + 7 * 86_400_000) return 'at is an ISO time in the future, at most 7 days away.'
      if (a.subject !== undefined && !isSubjectRef(a.subject)) return 'subject is a subject reference.'
      return { at, about, ...(a.subject === undefined ? {} : { subject: a.subject }) }
    },
    run: (a, _c, deps) => withProactive(deps, (c) => ok(`Check-back ${c.remindAt(a.at, a.about, a.subject).id} set.`)),
  }),
]
