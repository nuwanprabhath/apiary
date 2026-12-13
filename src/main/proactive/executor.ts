import { errorMessage } from '@shared/errors'
import { COULD_NOT_ACT_PREFIX, subjectKey, type Offer, type OfferAction } from '@shared/domain/proactive'
import type { ProactiveSettings } from '@shared/settings/proactiveSettings'
import { groupOf } from './gate'
import { localDate } from './hours'
import { FAILED_RUN_PREFIX } from './learning'
import { spendApproval } from './gateKeeper'
import type { ActionRunner, PipelineReads, SessionReads } from './ports'
import type { ProactiveService } from './proactiveService'

export interface ExecutorDeps {
  service: ProactiveService
  settings: () => ProactiveSettings
  runner: ActionRunner
  pipelines: PipelineReads
  sessions: SessionReads
  /** The GitLab username of the owner (from `glab auth status`), or null when unknown. */
  ownerGitlab: () => string | null
  /** Whether Apiary itself retried this job (the project in the form the watcher uses), so the retry is not the person's. */
  isOwnRetry: (project: string, jobId: number) => boolean
  now: () => number
  onUserSuperseded: (offer: Offer, at: number) => void
}

export interface Reservation { release(): void }
export interface ExecOutcome { ran: boolean; text: string }

const chosenAction = (offer: Offer): OfferAction | undefined => (offer.chosen === null ? undefined : offer.choices[offer.chosen])
/** The action's own job, never the subject the agent wrote on the offer. */
const retryKeyOf = (action: OfferAction, offer: Offer): string => (action.kind === 'ciJob' ? `ciJob:${action.project}:${String(action.jobId)}` : subjectKey(offer.subject))
const timeOfDayAt = (at: number): string => new Date(at).toTimeString().slice(0, 5)

/** Reserves caps synchronously, re-reads the subject, then runs the chosen action once. */
export class Executor {
  private day = ''
  private autonomousToday = 0
  private readonly investigations = new Set<string>()
  private readonly retried = new Set<string>()
  private readonly running = new Set<string>()

  constructor(private readonly deps: ExecutorDeps) {}

  /** Check and take every cap in one synchronous step; a string says which cap refused. */
  reserve(offer: Offer): Reservation | string {
    const s = this.deps.settings()
    const today = localDate(new Date(this.deps.now()))
    if (today !== this.day) { this.day = today; this.autonomousToday = 0 }
    const action = chosenAction(offer)
    if (action === undefined) return 'No choice was approved.'
    if (offer.autonomous && this.autonomousToday >= s.maxAutonomousPerDay) return `Daily limit of ${String(s.maxAutonomousPerDay)} actions without asking reached.`
    const isInvestigation = action.kind === 'startSession' && action.investigate
    if (isInvestigation && this.investigations.size >= s.maxInvestigations) return `Already ${String(s.maxInvestigations)} investigations running.`
    const retryKey = action.kind === 'ciJob' && action.op === 'retry' ? retryKeyOf(action, offer) : null
    if (retryKey !== null && this.retried.has(retryKey)) return 'This job was already retried once.'
    if (offer.autonomous) this.autonomousToday += 1
    if (isInvestigation) this.investigations.add(offer.id)
    if (retryKey !== null) this.retried.add(retryKey)
    return {
      release: () => {
        if (offer.autonomous) this.autonomousToday = Math.max(0, this.autonomousToday - 1)
        this.investigations.delete(offer.id)
        if (retryKey !== null) this.retried.delete(retryKey)
      },
    }
  }

  investigationEnded(offerId: string): void { this.investigations.delete(offerId) }

  async execute(offerId: string): Promise<string> { return (await this.executeOutcome(offerId)).text }

  /** `ran` is true only when the action itself ran and succeeded. */
  async executeOutcome(offerId: string): Promise<ExecOutcome> {
    const { service } = this.deps
    const refused = (text: string): ExecOutcome => ({ ran: false, text })
    if (this.running.has(offerId)) return refused('Already running.')
    const offer = service.offers.get(offerId)
    const action = offer === null ? undefined : chosenAction(offer)
    if (offer === null || offer.state !== 'approved' || action === undefined) return refused('Nothing to run.')
    const group = groupOf(action)
    if (this.deps.settings().groups[group] === 'off') {
      const why = `${group} is switched off in Settings → Regent → Proactive.`
      service.apply(offerId, { kind: 'report', text: `${COULD_NOT_ACT_PREFIX}${why}` })
      return refused(why)
    }
    const slot = this.reserve(offer)
    if (typeof slot === 'string') { service.apply(offerId, { kind: 'report', text: `${COULD_NOT_ACT_PREFIX}${slot}` }); return refused(slot) }
    this.running.add(offerId)
    try {
      if (!spendApproval(service, offerId)) { slot.release(); return refused('This offer was already used.') }
      const stale = await this.preflight(offer, action)
      if (stale !== null) {
        slot.release()
        service.apply(offerId, { kind: 'supersede', why: stale })
        return refused(stale)
      }
      const result = await this.deps.runner.run(action, offer)
      service.apply(offerId, { kind: 'report', text: result })
      return { ran: true, text: result }
    } catch (e) {
      slot.release()
      const text = `${FAILED_RUN_PREFIX}${errorMessage(e)}`
      service.apply(offerId, { kind: 'report', text })
      return refused(text)
    } finally {
      this.running.delete(offerId)
    }
  }

  /** Why the action no longer fits, or null. */
  async preflight(offer: Offer, action: OfferAction): Promise<string | null> {
    if (action.kind === 'ciJob') {
      const job = await this.deps.pipelines.job(action.project, action.jobId)
      if (job === null) return 'The job is gone.'
      if (action.op === 'retry' && job.status !== 'failed' && job.status !== 'canceled') {
        const owner = this.deps.ownerGitlab()
        if (owner !== null && job.userName === owner && !this.deps.isOwnRetry(action.project, job.id) && !this.deps.isOwnRetry(action.project, action.jobId)) {
          const at = this.deps.now()
          this.deps.onUserSuperseded(offer, at)
          return `You retried it yourself at ${timeOfDayAt(at)}.`
        }
        return `The job is already ${job.status}.`
      }
      if (action.op === 'cancel' && job.status !== 'pending' && job.status !== 'running' && job.status !== 'created') return `The job is already ${job.status}.`
    }
    if (action.kind === 'sendToSession') {
      if (!this.deps.sessions.exists(action.sessionId)) return 'The session is gone.'
      const last = this.deps.sessions.lastTurnAt(action.sessionId)
      if (last !== null && last > offer.createdAt) return 'The session has moved on since this was offered.'
    }
    return null
  }
}
