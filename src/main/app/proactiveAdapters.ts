import { tmpdir } from 'node:os'
import { asSessionId } from '@shared/domain/ids'
import type { ChatState } from '@shared/domain/chat'
import type { WorktreeCreateRequest } from '@shared/domain/git'
import type { ChoiceTarget, Offer, OfferAction } from '@shared/domain/proactive'
import type { SlackTextOptions } from '../proactive/slackFormat'
import type { ProactiveSettings } from '@shared/settings/proactiveSettings'
import { createExec } from '../exec/run'
import type { SessionDriver } from '../driving/sessionDriver'
import type { Deliver } from '../proactive/engine'
import type { GlabExec, GlabQueue } from '../proactive/glabQueue'
import { rec } from '../proactive/glabQueries'
import type { StartedInvestigation } from '../proactive/investigations'
import type { ActionRunner, SessionReads } from '../proactive/ports'
import { postBrief, postOffer, postReport } from '../desk/proactiveDesk'
import type { ProactiveDeskControl } from '../desk/deskPiece'
import type { SlackBridge } from '../slack/slackBridge'
import { notSentElsewhere } from '../residents/mcp/sendAnswer'

const GLAB_TIMEOUT_MS = 30_000
const BASELINE_JOBS_PER_PAGE = 100

/** Every glab process through `createExec`, honouring the queue's own timeout and env. */
export function glabExec(): GlabExec {
  return async (bin, args, o) => ({
    stdout: await createExec({ scope: 'proactive', timeoutMs: o?.timeoutMs ?? GLAB_TIMEOUT_MS, ...(o?.env !== undefined ? { env: o.env } : {}) })(bin, args, tmpdir()),
  })
}

/** How long a job usually queues and runs, in seconds, from the project's recent successful runs of it. */
export function baselineLoader(queue: Pick<GlabQueue, 'get'>): (project: string, job: string) => Promise<number[][]> {
  return async (project, job) => {
    const raw: unknown = await queue.get(`/projects/${encodeURIComponent(project)}/jobs?scope[]=success&per_page=${String(BASELINE_JOBS_PER_PAGE)}`)
    const jobs: unknown[] = Array.isArray(raw) ? raw : []
    const queued: number[] = [], ran: number[] = []
    for (const entry of jobs) {
      const j = rec(entry)
      if (j === null || j.name !== job) continue
      if (typeof j.queued_duration === 'number') queued.push(j.queued_duration)
      if (typeof j.duration === 'number') ran.push(j.duration)
    }
    return [queued, ran]
  }
}

/** The GitLab user glab is logged in as (`glab api user`), or null; read by `load`, answered by `read`. */
export function ownerReader(exec: GlabExec, glabPath: string): { read: () => string | null; load: () => Promise<void> } {
  let name: string | null = null
  return {
    read: () => name,
    load: async () => {
      const user = rec(JSON.parse((await exec(glabPath, ['api', 'user'])).stdout) as unknown)
      name = typeof user?.username === 'string' ? user.username : null
    },
  }
}

/** The newest turn start per session, from the chat states the service already emits. */
export class SessionTurns implements SessionReads {
  private readonly started = new Map<string, number>()

  constructor(private readonly known: (sessionId: string) => boolean) {}

  hear(state: ChatState): void {
    if (state.turnStartedAt !== null) this.started.set(state.sessionId, state.turnStartedAt)
  }

  exists(sessionId: string): boolean { return this.known(sessionId) }
  lastTurnAt(sessionId: string): number | null { return this.started.get(sessionId) ?? null }
}

/** Starts a read-only investigation session, marked under `offerId`, which is also the executor's slot key. */
export interface InvestigationStarter {
  startInvestigation(a: { folderId: string; worktree: WorktreeCreateRequest | undefined; message: string; offerId: string }): Promise<StartedInvestigation>
}

export const NO_INVESTIGATIONS = 'Investigations are not available here, so no session was started.'

export interface RunnerDeps {
  driver: Pick<SessionDriver, 'send' | 'startSession'>
  residents: { note(id: string, o: { text: string; label: string }): void }
  queue: Pick<GlabQueue, 'ciJob'>
  investigations: InvestigationStarter | null
}

const worktreeRequest = (w: { name: string; branch: string } | undefined): WorktreeCreateRequest | undefined =>
  (w === undefined ? undefined : { name: w.name, branch: { kind: 'new', branch: w.branch } })

/** Runs an approved action through the existing driving, resident and glab paths. */
export function actionRunner(d: RunnerDeps): ActionRunner {
  const run = async (action: OfferAction, offer: Offer): Promise<string> => {
    switch (action.kind) {
      case 'sendToSession': {
        const how = await d.driver.send(asSessionId(action.sessionId), action.message)
        if (typeof how === 'object') {
          if ('elsewhere' in how) throw new Error(notSentElsewhere('the session', how.elsewhere))
          return `Queued behind a waiting prompt: ${how.blocked}.`
        }
        return how === 'sent' ? 'Sent to the session.' : 'Typed into the session\'s terminal; Claude takes it in when its current turn ends.'
      }
      case 'startSession': {
        // The driver puts `[From Regent]` on every message it sends.
        if (action.investigate) {
          if (d.investigations === null) throw new Error(NO_INVESTIGATIONS)
          return (await d.investigations.startInvestigation({ folderId: action.folderId, worktree: worktreeRequest(action.worktree), message: action.message, offerId: offer.id })).text
        }
        const started = await d.driver.startSession(action.folderId, action.message, worktreeRequest(action.worktree))
        return `Started a session in ${started.folder.name}.`
      }
      case 'askResident':
        d.residents.note(action.residentId, { text: action.message, label: `Regent asked: ${action.message.slice(0, 80)}` })
        return 'Asked.'
      case 'ciJob': {
        const out = await d.queue.ciJob(action.op, action.project, action.jobId)
        return out.trim() === '' ? `Job ${String(action.jobId)}: ${action.op} done.` : out.trim().slice(0, 300)
      }
    }
  }
  return { run }
}

export interface DeliverDeps {
  settings: () => ProactiveSettings
  bridge: SlackBridge
  desk: ProactiveDeskControl
  describe: (a: OfferAction) => ChoiceTarget
  /** Regent's badge: how many offers wait, and the newest one's words. */
  attend: (attention: { count: number; summary: string } | null) => void
  openOffers: () => Offer[]
  /** An operating-system notification; absent in a test. */
  notify: () => ((title: string, body: string) => void) | null
  focused: () => boolean
}

/** Where an offer, a batch or the brief goes: Regent's badge and a notification, or Slack. */
export function deliverTo(d: DeliverDeps): Deliver {
  const slackOptions = (): SlackTextOptions => ({ ownerId: d.bridge.status().ownerId ?? '', nameUsers: d.settings().nameUsersInSlack, describe: d.describe })
  return {
    inApp: (offer, notify) => {
      const open = d.openOffers()
      d.attend({ count: Math.max(open.length, 1), summary: offer.summary.slice(0, 120) })
      const show = d.notify()
      if (notify && show !== null && d.settings().desktopNotifications && !d.focused()) show('Regent', offer.summary.slice(0, 160))
    },
    slack: (offer) => postOffer(d.bridge, d.desk, offer, slackOptions()),
    slackBatch: (offers) => postBrief(d.bridge, d.desk, { nightlies: [], doneForYou: [], goalsAtRisk: [], offers }, slackOptions()),
    brief: async (b, reach) => {
      if (reach === 'slack') { await postBrief(d.bridge, d.desk, b, slackOptions()); return }
      d.attend({ count: Math.max(b.offers.length, 1), summary: 'Your brief is ready' })
    },
    report: async (offer, text) => { await postReport(d.bridge, offer, text, slackOptions()) },
    awayCard: (text) => { d.attend({ count: 1, summary: text.slice(0, 120) }) },
  }
}
