import { randomUUID } from 'node:crypto'
import { isGitlabTraceRead } from '@shared/gitlabReads'
import { isPersonsTurn, type CardAnswer } from '@shared/domain/residents'
import { errorMessage } from '@shared/errors'
import { localizeTimes } from '@shared/time'
import { COULD_NOT_ACT_PREFIX, type Goal, type NewOfferInput, type Offer, type OfferAction, type Routine, type OfferAnswer, type SubjectRef } from '@shared/domain/proactive'
import { awayPhase, type ProactiveSettings } from '@shared/settings/proactiveSettings'
import type { ProactiveDeskControl } from '../desk/deskPiece'
import { fail, type CiJobs, type GuardRefusal, type ProactiveControl } from '../residents/mcp/toolKit'
import type { Engine } from '../proactive/engine'
import type { Executor } from '../proactive/executor'
import { allows, groupOf } from '../proactive/gate'
import { gateAndConsume } from '../proactive/gateKeeper'
import type { GlabQueue } from '../proactive/glabQueue'
import type { GoalBoardImpl } from '../proactive/goals'
import { inWindow, localDate } from '../proactive/hours'
import type { ProactiveClock } from '../proactive/watchers/clock'
import type { ProactiveService } from '../proactive/proactiveService'
import type { Brief } from '../proactive/slackFormat'
import { recentOffers } from '../residents/mcp/offerLines'
import { NO_INVESTIGATIONS, type InvestigationStarter } from './proactiveAdapters'
import { statusCommandRunner } from './statusCommands'

const URGENT_EXPIRY_MS = 2 * 3_600_000
const WORK_DAY_MS = 86_400_000
const CARD_WAIT_MS = 10 * 60_000
const GITLAB_READ_MAX = 20_000
const MAX_ROUTINES = 30
const AT_RISK_MS = 3 * WORK_DAY_MS

/** What fits of a GitLab answer, saying so when some was left out: a cut list otherwise reads as a whole one. */
function capRead(text: string, keepEnd: boolean): string {
  if (text.length <= GITLAB_READ_MAX) return text
  const size = `${String(GITLAB_READ_MAX)} of ${String(text.length)} characters`
  return keepEnd
    ? `[cut: the last ${size}]\n${text.slice(-GITLAB_READ_MAX)}`
    : `[cut: the first ${size}; for a list, read fewer at a time with per_page and page]\n${text.slice(0, GITLAB_READ_MAX)}`
}

/** When an offer stops being useful: two hours when urgent, else the end of the next work day. */
function offerExpiry(settings: ProactiveSettings, importance: Offer['importance'], now: number): number {
  if (importance === 'urgent') return now + URGENT_EXPIRY_MS
  const [h = 17, m = 0] = settings.workHours.end.split(':').map(Number)
  for (let ahead = 0; ahead < 9; ahead++) {
    const day = new Date(now + ahead * WORK_DAY_MS)
    const end = new Date(day.getFullYear(), day.getMonth(), day.getDate(), h, m).getTime()
    if (end > now + 3_600_000 && inWindow(settings.workHours, new Date(end - 60_000))) return end
  }
  return now + WORK_DAY_MS
}

export interface ControlDeps {
  service: ProactiveService
  settings: () => ProactiveSettings
  saveSettings: (next: ProactiveSettings) => void
  engine: Pick<Engine, 'offered' | 'currentRoutine' | 'brief' | 'reachFor'>
  queue: Pick<GlabQueue, 'agentGet' | 'ciJob' | 'job'>
  executor: Pick<Executor, 'reserve' | 'preflight'>
  goals: GoalBoardImpl
  checkBacks: Pick<ProactiveClock, 'add' | 'list' | 'done'>
  /** The calling resident's own card, so the person sees what is about to run. */
  askCard: (tool: string, summary: string, waitMs: number | null) => Promise<CardAnswer>
  /** The read-only investigation start the executor uses too; null where there is none, and then no investigation starts. */
  investigations: InvestigationStarter | null
  now: () => number
  /** Whether the `proactiveRegent` consent holds now; without it no turn but the person's own may write. */
  consented: () => boolean
  /** Whether the `gitlabWatching` consent holds now. */
  watchingConsented: () => boolean
}

/** `ProactiveControl` plus the brief, which Regent's tools and the desk's command both send. */
export interface ProactiveControlParts extends ProactiveControl {
  brief(b: Brief): Promise<string>
}

/** A call a rule allowed has no offer: the caps still count it, as an action taken without asking. */
function ruleOffer(action: OfferAction, now: number): Offer {
  const subject: SubjectRef = action.kind === 'ciJob' ? { type: 'job', project: action.project, id: action.jobId } : { type: 'session', id: action.kind === 'sendToSession' ? action.sessionId : '' }
  return {
    id: randomUUID(), createdAt: now, expiresAt: now, group: groupOf(action), importance: 'minor', signalIds: [], subject,
    summary: 'rule', why: 'rule', choices: [action], state: 'delegated', chosen: 0, answers: [], reports: [], autonomous: true,
  }
}

const describeAction = (a: OfferAction): string => {
  switch (a.kind) {
    case 'ciJob': return `${a.op} job ${String(a.jobId)} in ${a.project}`
    case 'sendToSession': return `send a message to session ${a.sessionId}`
    case 'startSession': return a.investigate ? 'start an investigation' : 'start a session'
    case 'askResident': return 'ask another resident'
  }
}

type CiOp = 'retry' | 'cancel'
type CiQueue = Pick<GlabQueue, 'ciJob' | 'job'>

/** The person's card for a CI job op, in GitLab's words for the job; true only on Allow. */
async function allowedOnCard(queue: CiQueue, askCard: ControlDeps['askCard'], op: CiOp, project: string, jobId: number): Promise<boolean> {
  const job = await queue.job(project, jobId)
  const what = job === null ? `job ${String(jobId)}` : `job "${job.name}" (#${String(job.id)}, ${job.status})`
  return (await askCard(`glab ci ${op}`, `${op === 'retry' ? 'Retry' : 'Cancel'} ${what} in ${project}`, CARD_WAIT_MS)) === 'allow'
}

async function runCiJob(queue: CiQueue, op: CiOp, project: string, jobId: number): Promise<string> {
  const out = (await queue.ciJob(op, project, jobId)).trim()
  return out === '' ? `Job ${String(jobId)}: ${op} done.` : out.slice(0, 300)
}

/** The person's own CI job ops: their card in the asking resident's chat, then glab on Allow. Built whatever proactive mode is doing. */
export function ciJobs(d: { queue: CiQueue; askCard: (residentId: string, tool: string, summary: string, waitMs: number | null) => Promise<CardAnswer> }): CiJobs {
  return {
    run: async (residentId, op, project, jobId) => {
      const ask: ControlDeps['askCard'] = (tool, summary, waitMs) => d.askCard(residentId, tool, summary, waitMs)
      return (await allowedOnCard(d.queue, ask, op, project, jobId)) ? runCiJob(d.queue, op, project, jobId) : null
    },
  }
}

const OFF_SENTENCE = 'Proactive mode is off, so nothing was done.'
const NO_CONSENT_SENTENCE = 'Proactive Regent has no consent in Settings → Privacy, so nothing was done.'
const SHADOW_SENTENCE = 'Shadow mode is on, so nothing was run. It is noted as "Would have run".'

export function proactiveControl(d: ControlDeps): ProactiveControlParts {
  const runStatusCommand = statusCommandRunner({ settings: d.settings })
  const gate: ProactiveControl['gate'] = (call) => {
    const s = d.settings()
    const ctx = { routineAllowsInvestigate: d.engine.currentRoutine()?.allowsInvestigate ?? false, now: d.now() }
    // A person's own request is never held back; everything else obeys the mode.
    if (!isPersonsTurn(call.origin)) {
      if (!d.consented()) return { ok: false, why: NO_CONSENT_SENTENCE }
      if (!s.enabled) return { ok: false, why: OFF_SENTENCE }
      if (s.shadow) {
        // A call refused anyway gets its normal refusal, not a "Would have run" it never could have.
        const verdict = allows(call, d.service.offers.all(), s.rules, s.groups, ctx)
        if (!verdict.ok) return { ok: false, why: verdict.why }
        const at = d.now()
        d.service.addActivity({ id: randomUUID(), at, kind: 'shadow', text: `Would have run: ${describeAction(call.action)}`, undoable: false })
        return { ok: false, why: SHADOW_SENTENCE }
      }
    }
    return gateAndConsume(call, d.service, s.rules, s.groups, ctx)
  }
  return {
    gate,
    reach: (importance) => d.engine.reachFor(importance),
    logNotice: (importance) => { d.service.addActivity({ id: randomUUID(), at: d.now(), kind: 'autonomous', text: `Started a Slack thread to reach you (${importance}).`, undoable: false }) },
    offer: (input: NewOfferInput) => {
      const now = d.now()
      const offer: Offer = {
        id: randomUUID(), createdAt: now, expiresAt: offerExpiry(d.settings(), input.importance, now), group: input.group, importance: input.importance,
        ...(input.goalId !== undefined ? { goalId: input.goalId } : {}), signalIds: input.signalIds, subject: input.subject, summary: input.summary, why: input.why,
        choices: input.choices, state: 'offered', chosen: null, answers: [], reports: [], autonomous: false,
      }
      d.service.addOffer(offer)
      const outcome = d.engine.offered(offer)
      return { offer, outcome }
    },
    report: (offerId, text) => {
      const t = d.service.apply(offerId, { kind: 'report', text })
      return t.found ? 'Reported.' : `There is no offer ${offerId}.`
    },
    list: () => d.service.offers.all().filter((o) => o.state === 'offered'),
    recent: () => recentOffers(d.service.offers.all(), d.now()),
    guard: async (action, offerId) => {
      // The gate has already spent the offer's approval and the tool performs the action itself, so
      // this repeats `Executor.executeOutcome`'s settling: a stale subject supersedes the offer, a
      // refused cap reports on it. The caller then has nothing left to report.
      const real = offerId === null ? null : d.service.offers.get(offerId)
      const offer = real ?? ruleOffer(action, d.now())
      const settle = (why: string, change: 'supersede' | 'report'): GuardRefusal => {
        if (real !== null) d.service.apply(real.id, change === 'supersede' ? { kind: 'supersede', why } : { kind: 'report', text: `${COULD_NOT_ACT_PREFIX}${why}` })
        return { ok: false, why, settled: real !== null }
      }
      const slot = d.executor.reserve(offer)
      if (typeof slot === 'string') return settle(slot, 'report')
      let stale: string | null
      try {
        stale = await d.executor.preflight(offer, action)
      } catch (e) {
        slot.release()
        return settle(`The check before acting failed: ${errorMessage(e)}`, 'report')
      }
      if (stale === null) return { ok: true, release: () => { slot.release() }, slotId: offer.id }
      slot.release()
      return settle(stale, 'supersede')
    },
    investigate: async (a) => {
      if (d.investigations === null) throw new Error(NO_INVESTIGATIONS)
      return d.investigations.startInvestigation({ folderId: a.folderId, worktree: a.worktree ?? undefined, message: a.message, offerId: a.slotId ?? randomUUID() })
    },
    ciCard: async (op, project, jobId, skipCard) => {
      if (!skipCard && !(await allowedOnCard(d.queue, d.askCard, op, project, jobId))) return null
      return runCiJob(d.queue, op, project, jobId)
    },
    gitlabRead: async (path, origin) => {
      // A read the person did not ask for is an automatic request to the GitLab server, as the watchers' are.
      if (!isPersonsTurn(origin) && !d.watchingConsented()) throw new Error('GitLab watching has no consent in Settings → Privacy, so nothing was read.')
      const read = await d.queue.agentGet(path)
      // Text as it is (JSON would escape every newline): a job trace's end holds the failure, a file reads from its start.
      return capRead(typeof read === 'string' ? read : JSON.stringify(localizeTimes(read)), isGitlabTraceRead(path))
    },
    statusCommand: async (name, origin) => (!isPersonsTurn(origin) && !d.consented() ? fail(NO_CONSENT_SENTENCE) : runStatusCommand(name)),
    goals: d.goals,
    remindAt: (at, about, subject) => d.checkBacks.add(at, about, subject),
    checkBacks: () => d.checkBacks.list(),
    dropCheckBack: (id) => {
      if (!d.checkBacks.list().some((c) => c.id === id)) return false
      d.checkBacks.done(id)
      return true
    },
    routines: () => d.settings().routines,
    setRoutine: (input) => {
      const s = d.settings()
      // Only Settings grants investigation: a tool call may come from injected text in a person's turn.
      const { id, name, days, time, instructions } = input
      const rest = { name, days, time, instructions }
      if (id === undefined) {
        if (s.routines.length >= MAX_ROUTINES) return `at most ${String(MAX_ROUTINES)} routines`
        const made: Routine = { ...rest, id: randomUUID().slice(0, 8), enabled: true, allowsInvestigate: false }
        d.saveSettings({ ...s, routines: [...s.routines, made] })
        return made
      }
      const old = s.routines.find((r) => r.id === id)
      if (old === undefined) return `There is no routine ${id.slice(0, 40)}.`
      if (old.builtin !== undefined) return 'built-in routines are edited in Settings.'
      const changed: Routine = { ...old, ...rest }
      d.saveSettings({ ...s, routines: s.routines.map((r) => (r.id === id ? changed : r)) })
      return changed
    },
    brief: async (b) => { await d.engine.brief(b); return 'Brief sent.' },
  }
}

export interface DeskControlDeps {
  service: ProactiveService
  settings: () => ProactiveSettings
  saveSettings: (next: ProactiveSettings) => void
  engine: Pick<Engine, 'brief' | 'pause' | 'resume'>
  now: () => number
}

/** What the open offers and the goals at risk say, for the morning brief and the `brief` command. */
function briefOf(offers: readonly Offer[], goals: readonly Goal[], now: number): Brief {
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
    setOffToday: (on) => {
      d.saveSettings({ ...d.settings(), offToday: on ? localDate(new Date(d.now())) : null })
      if (!on) d.engine.resume()
    },
    pause: (ms) => { d.engine.pause(ms) },
    brief: async () => { await d.engine.brief(briefOf(d.service.offers.all(), open(), d.now())) },
    goals: open,
    recordPost: (offerId, channel, ts, shown) => {
      const offer = d.service.offers.get(offerId)
      if (offer === null || offer.slack !== undefined) return
      d.service.offers.remove(offerId)
      d.service.addOffer({ ...offer, slack: { channel, ts, ...shown } })
    },
    posted: (offerId) => d.service.offers.get(offerId)?.slack !== undefined,
    nameUsers: () => d.settings().nameUsersInSlack,
    enabled: () => d.settings().enabled,
    onHoliday: () => awayPhase(d.settings().away, localDate(new Date(d.now()))) === 'now',
  }
}
