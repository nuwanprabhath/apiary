import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { IPC } from '@shared/api'
import type { ChatState } from '@shared/domain/chat'
import type { SessionId } from '@shared/domain/ids'
import type { LibraryStateService } from '../library/libraryStateService'
import { Investigations } from '../proactive/investigations'
import { turnGuardSettings } from '../residents/claudeSettings'
import type { NodeProbe } from '../residents/kinds/nodeProbe'
import { writeInvestigationGuard } from '../proactive/investigationGuard'
import { subjectKey, type ActivityEntry, type ChoiceTarget, type OfferAction, type Presence, type SubjectRef } from '@shared/domain/proactive'
import { REGENT_KIND } from '@shared/domain/residents'
import { errorMessage } from '@shared/errors'
import { sessionTitle } from '@shared/sessionTitle'
import type { ChatService } from '../chat/chatService'
import type { SessionDriver } from '../driving/sessionDriver'
import type { ProactiveDeskControl } from '../desk/deskPiece'
import type { CodeCipher } from '../slack/slackStore'
import { fireAndForget } from '../log/fireAndForget'
import { log } from '../log/logger'
import type { PrivacyGate } from '../privacy/privacyGate'
import { overLimit } from '../residents/residentUsage'
import type { ResidentService } from '../residents/residentService'
import type { SettingsService } from '../settings/settingsService'
import type { SlackBridge } from '../slack/slackBridge'
import type { SessionStore } from '../store/sessionStore'
import { broadcast } from '../windows/broadcast'
import { ActionLog } from '../proactive/actionLog'
import { AgentToken } from '../proactive/agentToken'
import { compact } from '../proactive/compaction'
import { describeChoice } from '../proactive/choiceTargets'
import { Engine } from '../proactive/engine'
import { GlabQueue, type GlabExec } from '../proactive/glabQueue'
import { GoalBoardImpl } from '../proactive/goals'
import type { Executor } from '../proactive/executor'
import type { ProactiveClock } from '../proactive/watchers/clock'
import type { PipelinesWatcher } from '../proactive/watchers/pipelines'
import { derivePresence, type PresenceProbe } from '../proactive/presence'
import { ProactiveService, type ProactiveServiceDeps } from '../proactive/proactiveService'
import { ProactiveStore } from '../proactive/proactiveStore'
import type { ContainerPaths } from './containerPaths'
import { actionRunner, deliverTo, glabExec, ownerReader, SessionTurns, type InvestigationStarter } from './proactiveAdapters'
import { ciJobs, deskControl, proactiveControl, type ProactiveControlParts } from './proactiveControl'
import type { CiJobs } from '../residents/mcp/toolKit'
import { PresenceProbes, type FocusSource, type PowerSource } from './proactiveProbes'
import { ProbeHost } from './proactiveProbeHost'
import { sessionSignals } from './proactiveSessions'
import { WakeTurns } from './proactiveTurns'
import { createWatching } from './proactiveWatching'
import { withCheckBackAbout, wireService } from './proactiveWiring'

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
  /** The person's own CI job ops (`ci_job` in their turn), whatever the mode. */
  ciJobs: CiJobs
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
  driver: Pick<SessionDriver, 'send' | 'startSession' | 'folders'>
  bridge: SlackBridge
  chat: Pick<ChatService, 'onState'>
  sessions: Pick<SessionStore, 'getSession'>
  mayRead: (sessionId: string) => boolean
  /** The session the front window's front tab shows, or null. */
  frontSession: () => string | null
  /** The default account's 5-hour usage in percent, or null when unknown. */
  usagePercent: () => number | null
  /** A test's `glab` (the container's `glabPath`); `glab` from the PATH when absent. */
  glabPath?: string | undefined
  glabExec?: GlabExec
  investigations?: InvestigationStarter | null
  now?: () => number
  tickMs?: number
  /** The engine's timers (its 30 s batch and 60 s tick); a test shortens them. */
  engineTimers?: { setTimer: (fn: () => void, ms: number) => unknown; clearTimer: (t: unknown) => void }
}

export interface ProactiveParts {
  service: ProactiveService
  store: ProactiveStore
  /** The read-only GitLab token Regent's and investigation shells get as `GITLAB_TOKEN` (`env()`). */
  agentToken: AgentToken
  /** The sessions started to investigate an offer, launched read-only (`launchPolicy`). */
  investigations: Investigations
  /** Writes what is pending; called at quit. */
  dispose(): void
}

/**
 * Offers, goals and activity: the two private files and the service over them. Nothing runs until
 * `createProactiveRuntime` is built over it and started. Built by `createContainer` and the contract loopback.
 */
export function createProactive(o: {
  paths: Pick<ContainerPaths, 'proactiveFile' | 'proactiveActionsFile' | 'investigationGuardDir'>
  settings: SettingsService
  resourcesDir: string
  history?: ProactiveServiceDeps['history']
  cancelHistory?: ProactiveServiceDeps['cancelHistory']
  cipher: CodeCipher
  now?: () => number
  /** Where Regent's `prepare` found `node`; an investigation's guard runs the same hook on it. Absent: a bare `node`. */
  node?: Pick<NodeProbe, 'path'>
}): ProactiveParts {
  const now = o.now ?? Date.now
  const retentionDays = (): number => o.settings.get().dataRetentionDays
  const store = new ProactiveStore({ main: o.paths.proactiveFile, actions: o.paths.proactiveActionsFile }, {
    compact: (d, a) => { compact(d, a, now(), retentionDays()) }, retentionDays,
  })
  const agentToken = new AgentToken(store, o.cipher)
  const service = new ProactiveService({
    store, agentToken, settings: () => o.settings.get().proactive, saveSettings: (next) => { o.settings.patch({ proactive: next }) }, now,
    history: o.history,
    cancelHistory: o.cancelHistory,
    emit: (state) => { broadcast(IPC.proactiveChanged, state) },
  })
  const hook = join(o.resourcesDir, 'residents', 'regent', 'turn-guard.mjs')
  const investigations = new Investigations(store, agentToken, {
    guardSettingsFile: () => writeInvestigationGuard(o.paths.investigationGuardDir, hook, (dir, hookPath) => turnGuardSettings(dir, hookPath, o.node?.path() ?? 'node')),
  })
  // Every change to the proactive settings (a rule kept, deleted or undone, `off today`, a save from
  // another window) reaches every window: the renderer's settings store re-reads on `proactiveChanged`.
  const offSettings = o.settings.onChange((next, prev) => { if (next.proactive !== prev.proactive) service.changed() })
  return { service, store, agentToken, investigations, dispose: () => { offSettings(); store.flush() } }
}

/**
 * Frees an investigation's slot when its chat exits (not when it exits to be restarted), forgets the marks and nudge times of sessions
 * that are gone, and hands back what the driver calls when Regent sends into a session.
 */
export function wireInvestigations(o: {
  investigations: Investigations
  chat: Pick<ChatService, 'onState' | 'isRestarting'>
  tracker: { subscribe(listener: (sessions: Record<string, { sessionId: string }>) => void): () => void }
  store: Pick<SessionStore, 'getSession'>
  library: Pick<LibraryStateService, 'snapshot' | 'set'>
}): { nudged: (sessionId: SessionId) => void } {
  o.chat.onState((state) => {
    if (state.previousSessionId !== null) o.investigations.follow(state.previousSessionId, state.sessionId)
    if (state.status === 'exited' && !o.chat.isRestarting(state.sessionId)) o.investigations.sessionEnded(state.sessionId)
  })
  o.tracker.subscribe((sessions) => o.investigations.followPtys(sessions))
  // Known in any form, archived included: a restored session must still find its restriction.
  const known = (id: string): boolean => o.store.getSession(id) !== null
  o.investigations.prune(known)
  const nudged = (sessionId: SessionId): void => {
    const kept = Object.entries(o.library.snapshot().state.regentNudged).filter(([id]) => known(id))
    o.library.set({ regentNudged: { ...Object.fromEntries(kept), [sessionId]: Date.now() } })
  }
  return { nudged }
}

/** Before any probe has read anything: the person is taken to be here. */
const NO_PROBE: PresenceProbe = { idleSeconds: null, locked: false, asleep: false, asleepSince: null, focused: true, frontSessionId: null, lastInputAt: null }

/** The enabled Regent's id; throws, in words, when there is none. */
function regentId(settings: SettingsService): string {
  const found = settings.get().residents.find((r) => r.kind === REGENT_KIND && r.enabled)
  if (found === undefined) throw new Error('Regent is not enabled.')
  return found.id
}

/** The pipelines the goals ask to watch: `sync` follows the goal board, `clear` unwatches them all. */
function goalWatches(board: GoalBoardImpl, pipelines: PipelinesWatcher, now: () => number): { sync(): void; clear(): void } {
  let watched = new Map<string, SubjectRef>()
  return {
    sync: () => {
      const next = new Map(board.watched().map((x) => [subjectKey(x), x]))
      for (const subject of next.values()) pipelines.watch(subject, board.dueToday(subject, new Date(now())))
      for (const [key, subject] of watched) if (!next.has(key)) pipelines.unwatch(subject)
      watched = next
    },
    clear: () => {
      for (const subject of watched.values()) pipelines.unwatch(subject)
      watched = new Map()
    },
  }
}

/** Hands the tools the control only while the mode runs and the `proactiveRegent` consent holds; follows both. */
function controlHandover(gate: Pick<PrivacyGate, 'allows' | 'onChange'>, set: (c: ProactiveControlParts | null) => void, control: ProactiveControlParts, running: () => boolean): { update(): void; dispose(): void } {
  let handed = false
  const update = (): void => {
    const next = running() && gate.allows('proactiveRegent')
    if (next === handed) return
    handed = next
    set(next ? control : null)
  }
  return { update, dispose: gate.onChange(update) }
}

/** Names a choice's target from the session store, the folders and the residents: main's data, never the agent's text. */
function targetDescriber(o: Pick<ProactiveInputs, 'sessions' | 'driver' | 'settings'>): (a: OfferAction) => ChoiceTarget {
  return (a) => describeChoice(a, {
    session: (id) => {
      const s = o.sessions.getSession(id)
      return s === null ? null : { title: sessionTitle(s) }
    },
    folder: (id) => o.driver.folders().find((f) => f.id === id) ?? null,
    resident: (id) => o.settings.get().residents.find((r) => r.id === id) ?? null,
  })
}

/** A turn Regent answered with "nothing to do" is hidden from the chat; the Activity tab keeps one line for it. */
function recordQuiet(label: string | undefined, at: number, activity: (entry: ActivityEntry) => void): void {
  if (label !== undefined) activity({ id: randomUUID(), at, kind: 'report', text: `${label} · nothing to do`, undoable: false })
}

/** A withheld chat is not heard at all, so no question or failure of it becomes a signal. */
export function readableOnly(feed: { hear(state: ChatState): void }, mayRead: (sessionId: string) => boolean): { hear(state: ChatState): void } {
  return { hear: (state) => { if (mayRead(state.sessionId)) feed.hear(state) } }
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

  service.setDescriber(targetDescriber(o))

  const exec = o.glabExec ?? glabExec()
  const glabPath = o.glabPath ?? 'glab'
  const queue = new GlabQueue({ exec, glabPath, now, readEnv: () => base.agentToken.env() })
  const owner = ownerReader(exec, glabPath)
  const actionLog = new ActionLog(store, now, () => gate.allows('learningFromActions'))
  const sessions = new SessionTurns((id) => { const s = o.sessions.getSession(id); return s !== null && !s.archived })
  const board = new GoalBoardImpl(store, now, () => { service.changed(); syncWatches() })
  const activity = (entry: ActivityEntry): void => { store.update((d) => ({ ...d, activity: [...d.activity, entry] })); service.changed() }
  const probeHost = new ProbeHost((env) => new PresenceProbes({
    powerMonitor: env.powerMonitor, focus: { ...env.focus, frontSessionId: () => o.frontSession() }, gate, settings, now,
    setTimer: (fn, ms) => timers.setTimer(fn, ms), clearTimer: (h) => { timers.clearTimer(h) },
    onChange: (prev, next) => { engine.presenceChanged(prev, next) },
  }))
  const presence = (): Presence => probeHost.probes?.presence() ?? derivePresence(NO_PROBE, settings(), new Date(now()))

  let notify: ProactiveEnv['notify'] = null
  let focused = (): boolean => true
  // The engine, the executor and the sinks need each other; each reads the other when it runs.
  const engineRef = (): Engine => engine
  const desk: ProactiveDeskControl = deskControl({
    service, settings, saveSettings: (next) => { o.settings.patch({ proactive: next }) }, now,
    engine: { brief: (b) => engineRef().brief(b), pause: (ms) => { engineRef().pause(ms) }, resume: () => { engineRef().resume() } },
  })
  const deliver = deliverTo({
    settings, bridge: o.bridge, desk, describe: targetDescriber(o), notify: () => notify, focused: () => focused(),
    attend: (attention) => { o.residents.outside.attend(regent(), attention) },
    openOffers: () => service.offers.all().filter((x) => x.state === 'offered'),
  })
  const sink = withCheckBackAbout((signal) => { engineRef().ingest(signal) }, () => clock.list())

  const { pipelines, clock, executor } = createWatching({
    settings, now, sink, queue, owner, sessions, actionLog, service, store, activity, watching, ...(o.tickMs === undefined ? {} : { loopMs: o.tickMs }),
    runner: actionRunner({ driver: o.driver, residents: o.residents, queue, investigations: o.investigations ?? null }),
  })
  // The investigation's slot, not its restriction: the session stays read-only for good.
  const offSlot = base.investigations.onSlotFree((offerId) => { executor.investigationEnded(offerId) })
  const wakes = new WakeTurns(() => { engine.turnEnded() })
  const timers = o.engineTimers ?? { setTimer: (fn: () => void, ms: number) => setTimeout(fn, ms), clearTimer: (h: unknown) => { clearTimeout(h as ReturnType<typeof setTimeout>) } }
  const engine = new Engine({
    service, executor, goals: board, actions: actionLog, presence, seenAt: (id) => probeHost.probes?.seenAt(id) ?? null, settings,
    // One held behind another turn is dropped if the consent or the mode has gone when that turn ends.
    wake: (text, shown) => wakes.wake(() => o.residents.outside.sendProactive(regent(), text, shown, () => regentAllowed('proactiveRegent'))),
    deliver, itemStates: () => [], sessions: () => [],
    allows: regentAllowed, mayRead: o.mayRead, usagePaused, now, ...(o.tickMs === undefined ? {} : { batchMs: o.tickMs }), ...timers,
  })
  // What chat sessions do reaches the engine as signals while the mode is on.
  const sessionFeed = sessionSignals({ sink, now, timers, watch: (subject) => { pipelines.watch(subject, false) } })
  // The person's own and Slack turns are not the engine's; `WakeTurns` pairs the rest with its wakes.
  const offTurn = o.residents.onTurnEnded((e) => { if (e.residentId === regent()) { wakes.ended(e.origin); recordQuiet(e.quiet, now(), activity) } })
  const control = proactiveControl({
    service, settings, saveSettings: (next) => { o.settings.patch({ proactive: next }) }, engine, queue, executor, goals: board, checkBacks: clock, now, investigations: o.investigations ?? null,
    askCard: (tool, summary, waitMs) => o.residents.outside.askCard(regent(), tool, summary, waitMs),
    consented: () => gate.allows('proactiveRegent'), watchingConsented: () => gate.allows('gitlabWatching'),
  })

  const watches = goalWatches(board, pipelines, now)
  const syncWatches = (): void => { watches.sync() }

  const unwire = wireService({
    service, settings, saveSettings: (next) => { o.settings.patch({ proactive: next }) }, queue, residents: o.residents,
    sink, enabled: () => settings().enabled, now,
    seen: { read: () => store.read().seenSignals, write: (next) => { store.update((d) => ({ ...d, seenSignals: next })) } },
  })
  let running = false
  const handover = controlHandover(gate, o.setControl, control, () => running)
  const readable = readableOnly(sessionFeed, o.mayRead)
  const offChat = o.chat.onState((state) => { sessions.hear(state); if (running) readable.hear(state) })
  const reconcile = (started: boolean): void => {
    const on = started && settings().enabled
    if (on === running) return
    running = on
    handover.update()
    if (on) {
      probeHost.start()
      sessionFeed.start()
      clock.start()
      syncWatches()
      if (gate.allows('gitlabWatching')) fireAndForget(owner.load().catch((e: unknown) => { log.warn('proactive', 'GitLab user unknown', { error: errorMessage(e) }) }), 'proactive')
    } else {
      probeHost.stop()
      sessionFeed.stop()
      clock.stop()
      watches.clear()
    }
  }

  return {
    engine, clock, pipelines, sessions, executor, control, desk,
    ciJobs: ciJobs({ queue, askCard: (id, tool, summary, waitMs) => o.residents.outside.askCard(id, tool, summary, waitMs) }),
    start: (env) => {
      notify = env.notify
      focused = () => env.focus.focused()
      probeHost.attach(env)
      const offSettings = o.settings.onChange((next, prev) => {
        if (next.proactive.enabled !== prev.proactive.enabled) reconcile(true)
        else if (next.proactive.awayDetection.enabled !== prev.proactive.awayDetection.enabled) probeHost.probes?.refresh()
      })
      reconcile(true)
      return () => {
        offSettings()
        reconcile(false)
        probeHost.attach(null)
      }
    },
    resumed: async () => {
      if (!running) return
      await Promise.all([clock.resumed(), pipelines.settle()])
    },
    dispose: () => {
      unwire()
      handover.dispose()
      offSlot()
      offTurn()
      offChat()
      clock.stop()
      engine.dispose()
    },
  }
}
