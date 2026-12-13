import { randomUUID } from 'node:crypto'
import type { ActivityEntry, Signal } from '@shared/domain/proactive'
import type { ProactiveSettings } from '@shared/settings/proactiveSettings'
import type { ActionLog } from '../proactive/actionLog'
import { Baselines } from '../proactive/baselines'
import { Executor } from '../proactive/executor'
import type { GlabQueue } from '../proactive/glabQueue'
import { inWindow } from '../proactive/hours'
import type { ActionRunner, SessionReads } from '../proactive/ports'
import type { ProactiveService } from '../proactive/proactiveService'
import type { ProactiveStore } from '../proactive/proactiveStore'
import { ProactiveClock } from '../proactive/watchers/clock'
import { PipelinesWatcher } from '../proactive/watchers/pipelines'
import { baselineLoader } from './proactiveAdapters'

export interface WatchingDeps {
  settings: () => ProactiveSettings
  now: () => number
  sink: (signal: Signal) => void
  queue: GlabQueue
  owner: { read: () => string | null }
  sessions: SessionReads
  actionLog: ActionLog
  service: ProactiveService
  store: ProactiveStore
  runner: ActionRunner
  /** Whether GitLab may be asked about now (proactive on and the consent given). */
  watching: () => boolean
  activity: (entry: ActivityEntry) => void
  /** The pipeline watcher's loop, in ms; its default unless a test sets it. */
  loopMs?: number
}

const activityEntryOf = (kind: ActivityEntry['kind'], text: string, at: number, offerId?: string): ActivityEntry =>
  ({ id: randomUUID(), at, kind, text, undoable: false, ...(offerId !== undefined ? { offerId } : {}) })

const timers = {
  setTimer: (fn: () => void, ms: number): unknown => setTimeout(fn, ms),
  clearTimer: (handle: unknown): void => { clearTimeout(handle as ReturnType<typeof setTimeout>) },
}

/** The pipeline watcher, the clock and the executor, over the same queue, store and service. */
export function createWatching(d: WatchingDeps): { pipelines: PipelinesWatcher; clock: ProactiveClock; executor: Executor } {
  const { settings, now } = d
  const pipelines = new PipelinesWatcher({
    queue: d.queue, baselines: new Baselines(baselineLoader(d.queue), now), sink: d.sink, owner: d.owner.read, now, ...timers, ...(d.loopMs === undefined ? {} : { loopMs: d.loopMs }),
    onUserAction: ({ id: _id, at: _at, ...event }) => { d.actionLog.add(event) },
    allowed: d.watching, isOwnRetry: (project, jobId) => d.queue.isOwnRetry(project, jobId),
  })
  const clock = new ProactiveClock({
    store: d.store, sink: d.sink, now, ...timers,
    reviewEveryMinutes: () => settings().reviewEveryMinutes, inWorkHours: (at) => inWindow(settings().workHours, at),
    // The situation review has its own periodic signal; listing it here would fire both for one moment.
    routines: () => settings().routines.filter((r) => r.enabled && r.id !== 'situation-review'),
    onMissed: (r) => { d.activity(activityEntryOf('missedRoutine', `${r.name} did not run: Apiary was not running at its time.`, now())) },
  })
  const executor = new Executor({
    service: d.service, settings, runner: d.runner, pipelines: d.queue, sessions: d.sessions, ownerGitlab: d.owner.read, isOwnRetry: (project, jobId) => d.queue.isOwnRetry(project, jobId), now,
    onUserSuperseded: (offer, at) => {
      d.actionLog.add({ kind: 'supersededByUser', subject: offer.subject })
      d.activity(activityEntryOf('superseded', `You did it yourself at ${new Date(at).toTimeString().slice(0, 5)}.`, at, offer.id))
    },
  })
  return { pipelines, clock, executor }
}
