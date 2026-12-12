import { IPC } from '@shared/api'
import { subjectKey, type ActivityEntry, type Presence, type Signal, type SubjectRef } from '@shared/domain/proactive'
import { REGENT_KIND } from '@shared/domain/residents'
import { errorMessage } from '@shared/errors'
import type { ChatService } from '../chat/chatService'
import type { SessionDriver } from '../driving/sessionDriver'
import type { ProactiveDeskControl } from '../desk/deskPiece'
import type { CodeCipher } from '../slack/slackStore'
import { fireAndForget } from '../log/fireAndForget'
import { log } from '../log/logger'
import type { PrivacyGate } from '../privacy/privacyGate'
import { safeStorageCipher } from '../remote/safeStorageCipher'
import { overLimit } from '../residents/residentUsage'
import type { ResidentService } from '../residents/residentService'
import type { SettingsService } from '../settings/settingsService'
import type { SlackBridge } from '../slack/slackBridge'
import type { SessionStore } from '../store/sessionStore'
import { broadcast } from '../windows/broadcast'
import { ActionLog } from '../proactive/actionLog'
import { AgentToken } from '../proactive/agentToken'
import { compact } from '../proactive/compaction'
import { Engine } from '../proactive/engine'
import { GlabQueue, type GlabExec } from '../proactive/glabQueue'
import { GoalBoardImpl } from '../proactive/goals'
import type { Executor } from '../proactive/executor'
import type { ProactiveClock } from '../proactive/watchers/clock'
import type { PipelinesWatcher } from '../proactive/watchers/pipelines'
import { derivePresence, type PresenceProbe } from '../proactive/presence'
import { ProactiveService } from '../proactive/proactiveService'
import { ProactiveStore } from '../proactive/proactiveStore'
import { buildSnapshot } from '../proactive/snapshot'
import type { ContainerPaths } from './containerPaths'
import { actionRunner, deliverTo, glabExec, ownerReader, SessionTurns, type InvestigationStarter } from './proactiveAdapters'
import { deskControl, proactiveControl, type ProactiveControlParts } from './proactiveControl'
import { PresenceProbes, type FocusSource, type PowerSource } from './proactiveProbes'
import { createWatching } from './proactiveWatching'
import { wireService } from './proactiveWiring'

/** What only Electron can supply, handed in once windows exist (`backgroundWork.ts`). */
export interface ProactiveEnv {
  powerMonitor: PowerSource
  focus: FocusSource
  /** An operating-system notification, or null. */
  notify: ((title: string, body: string) => void) | null
}

/** What runs while proactive mode is on: the engine, watchers, executor and the adapters to the rest of the app. */
export interface ProactiveRuntime {
  engine: Engine
  clock: ProactiveClock
  pipelines: PipelinesWatcher
  sessions: SessionTurns
  executor: Executor
  control: ProactiveControlParts
  /** What the Slack desk reaches. */
  desk: ProactiveDeskControl
  /** Starts the clock, watchers and probes while proactive mode is on, and follows the setting. Returns how to stop. */
  start(env: ProactiveEnv): () => void
  /** The machine woke: the clock settles and the pipelines are read once. */
  resumed(): Promise<void>
  /** Stops the listeners and writes what is pending; called at quit. */
  dispose(): void
}

export interface ProactiveInputs {
  settings: SettingsService
  privacyGate: Pick<PrivacyGate, 'allows' | 'onChange'>
  residents: ResidentService
  /** Hands the tools' gate to the residents while proactive mode is on (null when off). */
  setControl: (control: ProactiveControlParts | null) => void
  driver: Pick<SessionDriver, 'send' | 'startSession'>
  bridge: SlackBridge
  chat: Pick<ChatService, 'onState'>
  sessions: Pick<SessionStore, 'getSession'>
  /** The session the front window's front tab shows, or null. */
  frontSession: () => string | null
  /** The default account's 5-hour usage in percent, or null when unknown. */
  usagePercent: () => number | null
  /** A test's `glab` (the container's `glabPath`); `glab` from the PATH when absent. */
  glabPath?: string | undefined
  glabExec?: GlabExec
  investigations?: InvestigationStarter | null
  now?: () => number
}

export interface ProactiveParts {
  service: ProactiveService
  store: ProactiveStore
  /** The read-only GitLab token Regent's and investigation shells get as `GITLAB_TOKEN` (`env()`). */
  agentToken: AgentToken
  /** Writes what is pending; called at quit. */
  dispose(): void
}

/**
 * Offers, goals and activity: the two private files and the service over them. Nothing runs until
 * `createProactiveRuntime` is built over it and started. Built by `createContainer` and the contract loopback.
 */
export function createProactive(o: {
  paths: Pick<ContainerPaths, 'proactiveFile' | 'proactiveActionsFile'>
  settings: SettingsService
  cipher?: CodeCipher
  now?: () => number
}): ProactiveParts {
  const now = o.now ?? Date.now
  const retentionDays = (): number => o.settings.get().dataRetentionDays
  const store = new ProactiveStore({ main: o.paths.proactiveFile, actions: o.paths.proactiveActionsFile }, {
    compact: (d, a) => { compact(d, a, now(), retentionDays()) }, retentionDays,
  })
  const agentToken = new AgentToken(store, o.cipher ?? safeStorageCipher())
  const service = new ProactiveService({
    store, agentToken, settings: () => o.settings.get().proactive, saveSettings: (next) => { o.settings.patch({ proactive: next }) }, now,
    emit: (state) => { broadcast(IPC.proactiveChanged, state) },
  })
  return { service, store, agentToken, dispose: () => { store.flush() } }
}

/** Before any probe has read anything: the person is taken to be here. */
const NO_PROBE: PresenceProbe = { idleSeconds: null, locked: false, asleep: false, asleepSince: null, focused: true, frontSessionId: null, lastInputAt: null }

/** The enabled Regent's id; throws, in words, when there is none. */
function regentId(settings: SettingsService): string {
  const found = settings.get().residents.find((r) => r.kind === REGENT_KIND && r.enabled)
  if (found === undefined) throw new Error('Regent is not enabled.')
  return found.id
}

/** The engine and everything it drives, over `base`. Built by `createContainer`; nothing runs until `start`. */
export function createProactiveRuntime(base: ProactiveParts, o: ProactiveInputs): ProactiveRuntime {
  const { service, store } = base
  const now = o.now ?? Date.now
  const gate = o.privacyGate
  const settings = (): ReturnType<typeof o.settings.get>['proactive'] => o.settings.get().proactive

  const regent = (): string => regentId(o.settings)
  const watching = (): boolean => settings().enabled && gate.allows('gitlabWatching')
  const regentAllowed = (f: 'proactiveRegent' | 'proactiveSlack'): boolean => settings().enabled && gate.allows(f)
  const usagePaused = (): boolean => overLimit(o.settings.get().residents.find((r) => r.kind === REGENT_KIND)?.pauseAboveUsagePercent ?? 0, o.usagePercent())

  const exec = o.glabExec ?? glabExec()
  const glabPath = o.glabPath ?? 'glab'
  const queue = new GlabQueue({ exec, glabPath, now, readEnv: undefined })
  const owner = ownerReader(exec, glabPath)
  const actionLog = new ActionLog(store, now, () => gate.allows('learningFromActions'))
  const sessions = new SessionTurns((id) => { const s = o.sessions.getSession(id); return s !== null && !s.archived })
  const board = new GoalBoardImpl(store, now, () => { service.changed(); syncWatches() })
  const activity = (entry: ActivityEntry): void => { store.update((d) => ({ ...d, activity: [...d.activity, entry] })); service.changed() }
  let probes: PresenceProbes | null = null
  const presence = (): Presence => probes?.presence() ?? derivePresence(NO_PROBE, settings(), new Date(now()))

  let notify: ProactiveEnv['notify'] = null
  let focused = (): boolean => true
  const desk: ProactiveDeskControl = deskControl({
    service, settings, saveSettings: (next) => { o.settings.patch({ proactive: next }) }, now,
    engine: { brief: (b) => engine.brief(b) }, pause: (ms) => { engine.pause(ms) },
  })
  const shadowed = (): boolean => settings().shadow
  const deliver = deliverTo({
    settings, bridge: o.bridge, desk, notify: () => notify, focused: () => focused(),
    attend: (attention) => { o.residents.outside.attend(regent(), attention) },
    openOffers: () => service.offers.all().filter((x) => x.state === 'offered'),
  })
  const engine = new Engine({
    allows: regentAllowed, now, usagePaused, presence,
    wake: (text) => o.residents.outside.sendProactive(regent(), text),
    snapshot: (signals) => buildSnapshot({
      goals: board.all().filter((g) => g.status === 'inferred' || g.status === 'confirmed'), items: [], offers: service.offers.all().filter((x) => x.state === 'offered'),
      sessions: [], signals, presence: presence(), now: now(),
    }),
    routine: (id) => settings().routines.find((r) => r.id === id) ?? null,
    deliver: {
      inApp: (offer, n) => { deliver.inApp(offer, n) },
      slack: async (offer) => { if (!shadowed()) await deliver.slack(offer) },
      slackBatch: async (offers) => { if (!shadowed()) await deliver.slackBatch(offers) },
      brief: async (b) => { if (!shadowed()) await deliver.brief(b) },
    },
  })
  const sink = (signal: Signal): void => { fireAndForget(engine.ingest(signal), 'proactive') }

  const { pipelines, clock, executor } = createWatching({
    settings, now, sink, queue, owner, sessions, actionLog, service, store, activity, watching,
    runner: actionRunner({ driver: o.driver, residents: o.residents, queue, investigations: o.investigations ?? null }),
  })
  const control = proactiveControl({
    service, settings, engine, queue, executor, goals: board, checkBacks: clock, now,
    askCard: (tool, summary, waitMs) => o.residents.outside.askCard(regent(), tool, summary, waitMs),
    origin: () => o.residents.outside.currentOrigin(regent()),
  })

  let watched = new Map<string, SubjectRef>()
  function syncWatches(): void {
    const next = new Map(board.watched().map((x) => [subjectKey(x), x]))
    for (const subject of next.values()) pipelines.watch(subject, board.dueToday(subject, new Date(now())))
    for (const [key, subject] of watched) if (!next.has(key)) pipelines.unwatch(subject)
    watched = next
  }

  const unwire = wireService({
    service, store, settings, saveSettings: (next) => { o.settings.patch({ proactive: next }) }, engine, executor, queue, actionLog, residents: o.residents,
    sink, learning: () => gate.allows('learningFromActions'), shadow: shadowed, enabled: () => settings().enabled, now,
  })
  const offChat = o.chat.onState((state) => { sessions.hear(state) })

  let running = false
  const reconcile = (started: boolean): void => {
    const on = started && settings().enabled
    if (on === running) return
    running = on
    if (on) {
      o.setControl(control)
      clock.start()
      syncWatches()
      if (gate.allows('gitlabWatching')) fireAndForget(owner.load().catch((e: unknown) => { log.warn('proactive', 'GitLab user unknown', { error: errorMessage(e) }) }), 'proactive')
    } else {
      o.setControl(null)
      clock.stop()
      for (const subject of watched.values()) pipelines.unwatch(subject)
      watched = new Map()
    }
  }

  return {
    engine, clock, pipelines, sessions, executor, control, desk,
    start: (env) => {
      notify = env.notify
      focused = () => env.focus.focused()
      probes = new PresenceProbes({
        powerMonitor: env.powerMonitor, focus: { ...env.focus, frontSessionId: () => o.frontSession() }, gate, settings, now,
        setTimer: (fn, ms) => setTimeout(fn, ms), clearTimer: (h) => { clearTimeout(h as ReturnType<typeof setTimeout>) },
        onChange: (prev, next) => { engine.presenceChanged(prev, next) },
      })
      probes.start()
      const offSettings = o.settings.onChange((next, prev) => {
        if (next.proactive.enabled !== prev.proactive.enabled) reconcile(true)
      })
      reconcile(true)
      return () => {
        offSettings()
        reconcile(false)
        probes?.stop()
        probes = null
      }
    },
    resumed: async () => {
      if (!running) return
      await Promise.all([clock.resumed(), pipelines.settle()])
    },
    dispose: () => {
      unwire()
      offChat()
      clock.stop()
      engine.dispose()
    },
  }
}
