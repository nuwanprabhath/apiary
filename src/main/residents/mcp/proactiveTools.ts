import { errorMessage } from '@shared/errors'
import { IMPORTANCES, isActionGroup, type NewOfferInput, type Offer, type OfferAction } from '@shared/domain/proactive'
import { isAllowedReadPath, normaliseReadPath, READ_LIST, readRefusal } from './gitlabReadPath'
import { choicesRefusal, groupRefusal, normaliseChoices, normaliseImportance, importanceRefusal, OFFER_EXAMPLE, OFFER_SCHEMA, parseSubject } from './offerInput'
import { isOneOf } from '@shared/guards'
import { offeredText, offerLine } from './offerLines'
import { GOAL_TOOLS } from './goalTools'
import { STATUS_COMMAND_TOOL } from './statusCommandTool'
import { fail, ok, reportSpent, text, tool, type Tool, type ToolDeps, type ToolResult } from './toolKit'
import { OFFER, withProactive } from './withProactive'


function parseOffer(a: Record<string, unknown>): NewOfferInput | string {
  const summary = text(a.summary, 200)
  const why = text(a.why, 600)
  if (!isActionGroup(a.group)) return groupRefusal(a.group)
  const importance = normaliseImportance(a.importance)
  if (!isOneOf(IMPORTANCES, importance)) return importanceRefusal(a.importance)
  const subject = parseSubject(a.subject)
  if (typeof subject === 'string') return subject
  if (summary === null) return 'summary is 1 to 200 characters.'
  if (why === null) return 'why is 1 to 600 characters.'
  const choices = normaliseChoices(a.choices)
  const badChoices = choicesRefusal(choices)
  if (badChoices !== null) return badChoices
  const goalId = a.goalId === undefined ? undefined : text(a.goalId, 64)
  if (goalId === null) return 'goalId is a goal id.'
  const signals = a.signalIds === undefined ? [] : a.signalIds
  if (!Array.isArray(signals) || !signals.every((s) => typeof s === 'string' && s.length <= 64)) return 'signalIds is a list of signal ids.'
  return { group: a.group, importance, subject, summary, why, choices: choices as OfferAction[], signalIds: signals as string[], ...(goalId === undefined ? {} : { goalId }) }
}

interface BriefArgs { nightlies: string[]; doneForYou: string[]; goalsAtRisk: string[]; offerIds: string[] }
const BRIEF_ITEM_MAX = 300
const BRIEF_LIST_MAX = 20
const BRIEF_LIST = { type: 'array', maxItems: BRIEF_LIST_MAX, items: { type: 'string', maxLength: BRIEF_ITEM_MAX } }

function briefList(v: unknown): string[] | null {
  return Array.isArray(v) && v.length <= BRIEF_LIST_MAX && v.every((s) => typeof s === 'string' && s.length <= BRIEF_ITEM_MAX) ? (v as string[]) : null
}

function parseBrief(a: Record<string, unknown>): BriefArgs | string {
  const nightlies = briefList(a.nightlies)
  const doneForYou = briefList(a.doneForYou)
  const goalsAtRisk = briefList(a.goalsAtRisk)
  const offerIds = briefList(a.offerIds)
  if (nightlies === null || doneForYou === null || goalsAtRisk === null || offerIds === null) {
    return `nightlies, doneForYou, goalsAtRisk and offerIds are each a list of at most ${BRIEF_LIST_MAX} strings of at most ${BRIEF_ITEM_MAX} characters.`
  }
  return { nightlies, doneForYou, goalsAtRisk, offerIds }
}

interface CiArgs { op: 'retry' | 'cancel'; project: string; jobId: number; offerId: string | null }

/** A CI job op on the person's own request: their card, then glab on Allow. */
async function ownCiJob(deps: ToolDeps, residentId: string, a: CiArgs): Promise<ToolResult> {
  const jobs = deps.ciJobs?.() ?? null
  if (jobs === null) return fail('CI jobs cannot be run from here.')
  try {
    const done = await jobs.run(residentId, a.op, a.project, a.jobId)
    return ok(done ?? 'The user said no. Nothing was done.')
  } catch (e) {
    return fail(errorMessage(e).slice(0, 300))
  }
}

export const PROACTIVE_TOOLS: Tool[] = [
  tool<NewOfferInput>({
    name: 'offer', capability: OFFER,
    description: `Offer the user a next step. subject says what it is about: an MR is { type: 'mr', project: 'group/project', iid: 123 }, a pipeline or job { type, project, id }. choices is required: a list of 1 to 3 actions (yes means the first); the offer waits for their answer, and an approved one runs once. Never act on your own without an approved offer. Example call: ${JSON.stringify(OFFER_EXAMPLE)}`,
    inputSchema: OFFER_SCHEMA,
    parse: parseOffer,
    run: (a, _c, deps) => withProactive(deps, (c) => {
      const made = c.offer(a)
      return ok(offeredText(made.offer.id, made.outcome))
    }),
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
    description: 'The open offers and those of the last day, newest first: state, when, whether a rule approved it, and the last report.',
    inputSchema: { type: 'object', properties: {} },
    parse: () => ({}),
    run: (_a, _c, deps) => withProactive(deps, (c) => {
      const offers = c.recent()
      return ok(offers.length === 0 ? 'No offers.' : offers.map(offerLine).join('\n'))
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
    run: async (a, call, deps) => {
      if (deps.residents.kindOf(call.residentId) === null) return fail('This call could not be tied to a resident, so nothing was done.')
      const origin = deps.residents.currentOrigin(call.residentId)
      // The person's own request always shows their card, with proactive mode on or off.
      if (origin === 'user' || origin === 'slack') return ownCiJob(deps, call.residentId, a)
      return withProactive(deps, async (c) => {
        const action: OfferAction = { kind: 'ciJob', op: a.op, project: a.project, jobId: a.jobId }
        const gate = c.gate({ action, offerId: a.offerId, origin })
        if (!gate.ok) return fail(gate.why)
        const spent = gate.offerId
        // An offer or a rule allowed it: no card, but the executor's caps and pre-flight still apply.
        const held = await c.guard(action, spent)
        if (!held.ok) {
          if (!held.settled) reportSpent(c, spent, false, held.why)
          return fail(held.why)
        }
        try {
          const done = await c.ciCard(a.op, a.project, a.jobId, true)
          if (done === null) held.release()
          reportSpent(c, spent, done !== null, done ?? 'the user said no.')
          return ok(done ?? 'The user said no. Nothing was done.')
        } catch (e) {
          held.release()
          reportSpent(c, spent, false, errorMessage(e))
          throw e
        }
      })
    },
  }),
  tool<{ path: string }>({
    name: 'gitlab_read', capability: 'gitlab.read',
    description: `Read GitLab (GET only). A full URL, a raw group/project and a missing leading slash are fixed for you. Readable, one example each: ${READ_LIST}. Nothing else.`,
    inputSchema: { type: 'object', properties: { path: { type: 'string' } }, required: ['path'], additionalProperties: false },
    parse: (a) => {
      if (Object.keys(a).some((k) => k !== 'path')) return 'gitlab_read takes only a path; it never sends a method or flags.'
      const raw = text(a.path, 500)
      if (raw === null) return readRefusal('')
      const path = normaliseReadPath(raw)
      return isAllowedReadPath(path) ? { path } : readRefusal(raw)
    },
    run: (a, call, deps) => withProactive(deps, async (c) => ok(await c.gitlabRead(a.path, deps.residents.currentOrigin(call.residentId)))),
  }),
  tool<BriefArgs>({
    name: 'send_brief', capability: OFFER,
    description: 'Send the morning brief: what the nightlies did, what was done for the user, goals at risk, and the open offers (by id) worth their attention.',
    inputSchema: {
      type: 'object',
      properties: { nightlies: BRIEF_LIST, doneForYou: BRIEF_LIST, goalsAtRisk: BRIEF_LIST, offerIds: BRIEF_LIST },
      required: ['nightlies', 'doneForYou', 'goalsAtRisk', 'offerIds'],
    },
    parse: parseBrief,
    run: (a, _c, deps) => withProactive(deps, async (c) => {
      const open = c.list()
      const unknown = a.offerIds.filter((id) => !open.some((o) => o.id === id))
      if (unknown.length > 0) return fail(`No such offer: ${unknown.join(', ')}.`)
      const offers: Offer[] = open.filter((o) => a.offerIds.includes(o.id))
      return ok(await c.brief({ nightlies: a.nightlies, doneForYou: a.doneForYou, goalsAtRisk: a.goalsAtRisk, offers }))
    }),
  }),
  STATUS_COMMAND_TOOL,
  ...GOAL_TOOLS,
]
