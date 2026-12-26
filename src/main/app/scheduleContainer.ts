import { neutraliseFromRegent } from '@shared/domain/chat'
import { UUID_RE, asAccountId, asSessionId, type ProviderId, type SessionId } from '@shared/domain/ids'
import { PROVIDER_CAPABILITIES } from '@shared/domain/provider'
import { IPC } from '@shared/api'
import type { AccountService } from '../accounts/accountService'
import type { ChatService } from '../chat/chatService'
import { ptysOnSession } from '../claude/trackerAccounts'
import { createExec } from '../exec/run'
import { runWithInput } from '../exec/runWithInput'
import { loginShell } from '../exec/loginShell'
import type { PtyManager } from '../pty/ptyManager'
import { AUTO_CONTINUE_KEY, autoContinueOf } from '@shared/autoContinue'
import { ignoreErrors } from '@shared/ignoreErrors'
import { fireAndForget } from '../log/fireAndForget'
import { AutoContinue, lastLimitHit } from '../schedule/autoContinue'
import { limitResetInTranscript, sessionFileTail } from '../schedule/limitReset'
import { NO_OS_SCHEDULER, atScheduler, firstAvailable, launchdScheduler, systemdScheduler, type OsScheduler } from '../schedule/osScheduler'
import { ScheduledJobs } from '../schedule/scheduledJobs'
import { ScheduleService } from '../schedule/scheduleService'
import { createScheduleStore } from '../schedule/scheduleStore'
import type { UsageFeed } from '../statusBar/claudeUsage/usageFeed'
import type { SessionStore } from '../store/sessionStore'
import { broadcast } from '../windows/broadcast'
import type { ContainerPaths } from './containerPaths'
import type { RuntimeEnv } from './env'

export const RESTRICTED_NOTE = "Regent's investigation sessions are read-only, so messages cannot be scheduled into them."

/**
 * In-app delivery of a scheduled message: refused for an investigation session (also one scheduled
 * before it became one), and a typed leading `[From Regent]` is neutralised as in the composer.
 */
export function guardedDelivery(
  isRestricted: (sessionId: SessionId) => boolean,
  send: (sessionId: SessionId, text: string) => Promise<void>,
): (sessionId: SessionId, text: string) => Promise<void> {
  return (sessionId, text) => (isRestricted(sessionId) ? Promise.reject(new Error(RESTRICTED_NOTE)) : send(sessionId, neutraliseFromRegent(text)))
}

/** A session nobody has a row for is Claude's. */
const providerOf = (store: SessionStore, sessionId: SessionId): ProviderId => store.providers.providerOf(sessionId) ?? 'claude'

/**
 * Whether the session's account is known to be at its usage limit now: the usage meter says so, or
 * its file ends in a limit line nobody has answered. False for a provider that reports no reset.
 */
export function atKnownLimit(
  o: { store: SessionStore; accounts: Pick<AccountService, 'accountOf'>; usage: Pick<UsageFeed, 'limitResetsAt'> },
  sessionId: SessionId,
  now = Date.now(),
): boolean {
  if (!PROVIDER_CAPABILITIES[providerOf(o.store, sessionId)].accounts.limitReset) return false
  if ((o.usage.limitResetsAt(o.accounts.accountOf(sessionId)) ?? 0) > now) return true
  const file = o.store.getSession(sessionId)?.filePath
  if (file === undefined) return false
  const hit = lastLimitHit(ignoreErrors(() => sessionFileTail(file), 'a session file that is gone') ?? '')
  return hit !== null && !hit.answered && hit.resetsAt > now
}

/** The machine's one-shot job scheduler: launchd on a Mac, a systemd user timer or `at` on Linux. */
function osSchedulerFor(o: { platform: NodeJS.Platform; script: string; homeDir: string; uid: number }): OsScheduler {
  const exec = createExec({ scope: 'schedule', timeoutMs: 15_000 })
  if (o.platform === 'darwin') return launchdScheduler({ exec, script: o.script, homeDir: o.homeDir, uid: o.uid })
  if (o.platform !== 'linux') return NO_OS_SCHEDULER
  const runInput = async (file: string, args: string[], input: string): Promise<void> => {
    const result = await runWithInput(file, args, { input, timeoutMs: 15_000, scope: 'schedule' })
    if (result.code !== 0) throw new Error(result.stderr.trim() || `${file} exited with ${String(result.code)}`)
  }
  return firstAvailable([
    systemdScheduler({ exec, script: o.script, homeDir: o.homeDir }),
    atScheduler({ exec, runInput, script: o.script, homeDir: o.homeDir }),
  ])
}

/** Whether scheduled messages get OS jobs: `APIARY_OS_SCHEDULER` decides, else on except in a headless (test) run, which must leave nothing on the machine. */
export function osJobsWanted(env: Pick<RuntimeEnv, 'osScheduler' | 'headless'>): boolean {
  return env.osScheduler === undefined ? !env.headless : env.osScheduler === 'on'
}

export interface ScheduleParts {
  service: ScheduleService
  jobs: ScheduledJobs
}

/**
 * Scheduled messages over this machine's sessions: the store, the files the OS job reads, the OS
 * scheduler (`os: false` for a run that must leave no job on the machine) and how a message is
 * delivered while Apiary runs. Built by `createContainer` and the contract loopback alike.
 */
export function createSchedules(o: {
  paths: Pick<ContainerPaths, 'userData' | 'scheduledMessagesFile' | 'configRoot'>
  /** Where the OS job lives (the home folder); null for a run that must leave no job on the machine. */
  os: { homeDir: string } | null
  store: SessionStore
  accounts: AccountService
  chat: ChatService
  service: { pty: PtyManager; claudeBin: string | null; sendPrompt(ptyId: string, text: string): Promise<void>; plugins: { usage: UsageFeed } }
  /** Test-only (`APIARY_SCHEDULE_MODEL`). */
  model: string | undefined
  /** Whether the session is one Regent's investigation (read-only): nothing is scheduled into it, since the OS job's claude carries no restriction. */
  isRestricted: (sessionId: SessionId) => boolean
}): ScheduleParts {
  const jobs = new ScheduledJobs(o.paths.userData)
  const configRoot = o.paths.configRoot
  const accountOf = (sessionId: SessionId): string => o.accounts.accountOf(sessionId)
  const service = new ScheduleService({
    store: createScheduleStore(o.paths.scheduledMessagesFile),
    os: o.os === null ? NO_OS_SCHEDULER : osSchedulerFor({ platform: process.platform, script: jobs.script, homeDir: o.os.homeDir, uid: process.getuid?.() ?? 0 }),
    jobs,
    session: (sessionId) => {
      if (o.isRestricted(sessionId)) throw new Error(RESTRICTED_NOTE)
      const found = o.store.getSession(sessionId)
      if (found === null || found.cwd === null) throw new Error(`Unknown session: ${sessionId}`)
      return { cwd: found.cwd, account: accountOf(sessionId), provider: providerOf(o.store, sessionId) }
    },
    launch: (account) => ({
      claudeBin: o.service.claudeBin ?? 'claude',
      shell: loginShell(),
      env: o.accounts.launchEnv(o.accounts.resolve(asAccountId(account))),
      ...(o.model !== undefined ? { model: o.model } : {}),
    }),
    deliver: guardedDelivery(o.isRestricted, (sessionId, text) => deliver({ ...o, configRoot, providerOf: (id) => providerOf(o.store, id) }, sessionId, text)),
    limitResetsAt: (sessionId) => {
      if (!PROVIDER_CAPABILITIES[providerOf(o.store, sessionId)].accounts.limitReset) return null
      const usage = o.service.plugins.usage.limitResetsAt(o.accounts.accountOf(sessionId))
      if (usage !== null) return { at: usage, source: 'usage' }
      const file = o.store.getSession(sessionId)?.filePath
      const fromTranscript = file === undefined ? null : limitResetInTranscript(file)
      return fromTranscript === null ? null : { at: fromTranscript, source: 'transcript' }
    },
    onChanged: (state) => { broadcast(IPC.scheduleChanged, state) },
  })
  return { service, jobs }
}

/** The session a changed session file belongs to: `<project>/<session uuid>.jsonl`, never a subagent's own file. */
export function sessionOfFile(path: string): SessionId | null {
  const parts = path.split(/[\\/]/)
  const name = parts.at(-1) ?? ''
  if (!name.endsWith('.jsonl') || parts.at(-2) === 'subagents') return null
  const id = name.slice(0, -'.jsonl'.length)
  return UUID_RE.test(id) ? asSessionId(id) : null
}

/**
 * Auto continue over the scheduled messages: on for a session when its chat says so, else when the
 * global setting does. A settings change re-checks the pending ones.
 */
export function createAutoContinue(o: {
  schedules: ScheduleService
  settings: { get(): { autoContinue: boolean }; onChange(fn: (next: { autoContinue: boolean }, prev: { autoContinue: boolean }) => void): unknown }
  library: { snapshot(): { state: { chatSettings: Record<string, Record<string, boolean> | undefined> } }; onChange(fn: () => void): unknown }
}): AutoContinue {
  const auto = new AutoContinue({
    enabled: (sessionId) => autoContinueOf(o.library.snapshot().state.chatSettings[sessionId]?.[AUTO_CONTINUE_KEY], o.settings.get().autoContinue).on,
    schedules: o.schedules,
    readTail: (file) => ignoreErrors(() => sessionFileTail(file), 'a session file that is gone') ?? '',
  })
  o.settings.onChange((next, prev) => { if (next.autoContinue !== prev.autoContinue) fireAndForget(auto.review(), 'schedule') })
  o.library.onChange(() => { fireAndForget(auto.review(), 'schedule') })
  return auto
}

/**
 * Where the session watcher and session removal reach auto continue, which is built after them
 * (with the schedules); before `attach` they reach nothing.
 */
export function autoContinueSlot(): {
  attach: (auto: AutoContinue) => void
  filesChanged: (paths: string[]) => void
  sessionRemoved: (id: SessionId) => void
} {
  let auto: AutoContinue | null = null
  return {
    attach: (a) => { auto = a },
    filesChanged: (paths) => {
      for (const path of paths) {
        const sessionId = sessionOfFile(path)
        if (sessionId !== null && auto !== null) fireAndForget(auto.transcriptChanged(sessionId, path), 'schedule')
      }
    },
    sessionRemoved: (id) => { if (auto !== null) fireAndForget(auto.sessionRemoved(id), 'schedule') },
  }
}

/**
 * Sends a scheduled message the way the person would: into the session's running chat (queued if
 * it is busy, as the composer does), else typed into its terminal's claude, else its chat started
 * headlessly — which takes a terminal's claude over, one process per session — and sent.
 */
async function deliver(
  o: { chat: ChatService; service: { pty: PtyManager; sendPrompt(ptyId: string, text: string): Promise<void> }; configRoot: string; accounts: AccountService; model: string | undefined; providerOf: (id: SessionId) => ProviderId },
  sessionId: SessionId,
  text: string,
): Promise<void> {
  // A provider switched off since the message was scheduled is refused by name.
  o.chat.requireEnabled(sessionId)
  const chat = o.chat.state(sessionId)
  if (chat !== null && chat.status !== 'exited') { o.chat.send(sessionId, text); return }
  // Claude's terminals are found by its pid files; another provider's by what Apiary matched them to.
  const terminal = o.providerOf(sessionId) === 'claude'
    ? ptysOnSession(o.service.pty, o.configRoot, o.accounts, sessionId)[0]
    : o.chat.terminalsOf(sessionId)[0]
  if (terminal !== undefined) { await o.service.sendPrompt(terminal, text); return }
  await o.chat.start(sessionId, { takeOver: true, ...(o.model !== undefined ? { model: o.model } : {}) })
  o.chat.send(sessionId, text)
}
