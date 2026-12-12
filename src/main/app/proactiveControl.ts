import { randomUUID } from 'node:crypto'
import type { CardAnswer, ResidentTurnOrigin } from '@shared/domain/residents'
import type { Goal, NewOfferInput, Offer, OfferAction, OfferAnswer } from '@shared/domain/proactive'
import type { ProactiveSettings } from '@shared/settings/proactiveSettings'
import type { ProactiveDeskControl } from '../desk/deskPiece'
import { fireAndForget } from '../log/fireAndForget'
import type { ProactiveControl } from '../residents/mcp/toolKit'
import type { Engine } from '../proactive/engine'
import type { Executor } from '../proactive/executor'
import { gateAndConsume } from '../proactive/gateKeeper'
import type { GlabQueue } from '../proactive/glabQueue'
import type { GoalBoardImpl } from '../proactive/goals'
import { inWindow, localDate } from '../proactive/hours'
import type { CheckBacks } from '../proactive/ports'
import type { ProactiveService } from '../proactive/proactiveService'
import type { Brief } from '../proactive/slackFormat'

const URGENT_EXPIRY_MS = 2 * 3_600_000
const DAY_MS = 86_400_000
const CARD_WAIT_MS = 10 * 60_000
const READ_MAX = 20_000
const AT_RISK_MS = 3 * DAY_MS

/** When an offer stops being useful: two hours when urgent, else the end of the next work day. */
export function offerExpiry(settings: ProactiveSettings, importance: Offer['importance'], now: number): number {
  if (importance === 'urgent') return now + URGENT_EXPIRY_MS
  const [h = 17, m = 0] = settings.workHours.end.split(':').map(Number)
  for (let ahead = 0; ahead < 9; ahead++) {
    const day = new Date(now + ahead * DAY_MS)
    const end = new Date(day.getFullYear(), day.getMonth(), day.getDate(), h, m).getTime()
    if (end > now + 3_600_000 && inWindow(settings.workHours, new Date(end - 60_000))) return end
  }
  return now + DAY_MS
}

export interface ControlDeps {
  service: ProactiveService
  settings: () => ProactiveSettings
  engine: Pick<Engine, 'offered' | 'currentRoutine' | 'brief'>
  queue: Pick<GlabQueue, 'agentGet' | 'ciJob' | 'job'>
  executor: Pick<Executor, 'reserve'>
  goals: GoalBoardImpl
  checkBacks: Pick<CheckBacks, 'add'>
  /** The calling resident's own card, so the person sees what is about to run. */
  askCard: (tool: string, summary: string, waitMs: number | null) => Promise<CardAnswer>
  origin: () => ResidentTurnOrigin
  now: () => number
}

/** `ProactiveControl` plus the brief, which Regent's tools and the desk's command both send. */
export interface ProactiveControlParts extends ProactiveControl {
  brief(b: Brief): Promise<string>
}

const sameJob = (a: OfferAction | undefined, op: 'retry' | 'cancel', project: string, jobId: number): boolean =>
  a !== undefined && a.kind === 'ciJob' && a.op === op && a.project === project && a.jobId === jobId

/** The offer whose approval a tool call just spent, found by its action (a rule-allowed call has none). */
function spentOffer(offers: readonly Offer[], op: 'retry' | 'cancel', project: string, jobId: number): Offer | null {
  return offers.find((o) => o.state === 'delegated' && o.chosen !== null && sameJob(o.choices[o.chosen], op, project, jobId)) ?? null
}

/** A call a rule allowed has no offer: the caps still count it, as an action taken without asking. */
function ruleOffer(action: OfferAction, now: number): Offer {
  return {
    id: randomUUID(), createdAt: now, expiresAt: now, group: 'ciWrite', importance: 'minor', signalIds: [], subject: { type: 'job', project: action.kind === 'ciJob' ? action.project : '', id: action.kind === 'ciJob' ? action.jobId : 0 },
    summary: 'rule', why: 'rule', choices: [action], state: 'delegated', chosen: 0, answers: [], reports: [], autonomous: true,
  }
}

export function proactiveControl(d: ControlDeps): ProactiveControlParts {
  const gate: ProactiveControl['gate'] = (call) => {
    const s = d.settings()
    return gateAndConsume(call, d.service, s.rules, s.groups, { routineAllowsInvestigate: d.engine.currentRoutine()?.allowsInvestigate ?? false })
  }
  return {
    gate,
    offer: (input: NewOfferInput) => {
      const now = d.now()
      const offer: Offer = {
        id: randomUUID(), createdAt: now, expiresAt: offerExpiry(d.settings(), input.importance, now), group: input.group, importance: input.importance,
        ...(input.goalId !== undefined ? { goalId: input.goalId } : {}), signalIds: input.signalIds, subject: input.subject, summary: input.summary, why: input.why,
        choices: input.choices, state: 'offered', chosen: null, answers: [], reports: [], autonomous: false,
      }
      d.service.addOffer(offer)
      fireAndForget(d.engine.offered(offer), 'proactive')
      return offer
    },
    report: (offerId, text) => {
      const t = d.service.apply(offerId, { kind: 'report', text })
      return t.found ? 'Reported.' : `There is no offer ${offerId}.`
    },
    list: () => d.service.offers.all().filter((o) => o.state === 'offered' || o.state === 'approved' || o.state === 'delegated'),
    ciCard: async (op, project, jobId, skipCard) => {
      const action: OfferAction = { kind: 'ciJob', op, project, jobId }
      if (!skipCard) {
        const job = await d.queue.job(project, jobId)
        const what = job === null ? `job ${String(jobId)}` : `job "${job.name}" (#${String(job.id)}, ${job.status})`
        if ((await d.askCard(`glab ci ${op}`, `${op === 'retry' ? 'Retry' : 'Cancel'} ${what} in ${project}`, CARD_WAIT_MS)) !== 'allow') return null
      }
      const slot = skipCard ? d.executor.reserve(spentOffer(d.service.offers.all(), op, project, jobId) ?? ruleOffer(action, d.now())) : null
      if (typeof slot === 'string') throw new Error(slot)
      try {
        const out = (await d.queue.ciJob(op, project, jobId)).trim()
        return out === '' ? `Job ${String(jobId)}: ${op} done.` : out.slice(0, 300)
      } catch (e) {
        slot?.release()
        throw e
      }
    },
    gitlabRead: async (path) => JSON.stringify(await d.queue.agentGet(path)).slice(0, READ_MAX),
    turnOrigin: d.origin,
    goals: d.goals,
    remindAt: (at, about, subject) => d.checkBacks.add(at, about, subject),
    brief: (b) => d.engine.brief(b),
  }
}

export interface DeskControlDeps {
  service: ProactiveService
  settings: () => ProactiveSettings
  saveSettings: (next: ProactiveSettings) => void
  engine: Pick<Engine, 'brief'>
  now: () => number
  pause: (ms: number) => void
}

/** What the open offers and the goals at risk say, for the morning brief and the `brief` command. */
export function briefOf(offers: readonly Offer[], goals: readonly Goal[], now: number): Brief {
  return {
    nightlies: [], doneForYou: [],
    goalsAtRisk: goals.filter((g) => (g.status === 'confirmed' || g.status === 'inferred') && g.deadline !== undefined && g.deadline - now < AT_RISK_MS).map((g) => g.title),
    offers: offers.filter((o) => o.state === 'offered'),
  }
}

/** The Slack desk's reach into proactive mode. */
export function deskControl(d: DeskControlDeps): ProactiveDeskControl {
  const open = (): Goal[] => d.service.state().goals.filter((g) => g.status === 'inferred' || g.status === 'confirmed')
  return {
    offerByThread: (ts) => d.service.offers.all().find((o) => o.slack?.ts === ts) ?? null,
    answer: (id: string, a: OfferAnswer) => d.service.answer(id, a, 'slack'),
    setOffToday: (on) => { d.saveSettings({ ...d.settings(), offToday: on ? localDate(new Date(d.now())) : null }) },
    pause: d.pause,
    brief: async () => { await d.engine.brief(briefOf(d.service.offers.all(), open(), d.now())) },
    goals: open,
    recordPost: (offerId, channel, ts) => {
      const offer = d.service.offers.get(offerId)
      if (offer === null) return
      d.service.offers.remove(offerId)
      d.service.addOffer({ ...offer, slack: { channel, ts } })
    },
    nameUsers: () => d.settings().nameUsersInSlack,
  }
}
