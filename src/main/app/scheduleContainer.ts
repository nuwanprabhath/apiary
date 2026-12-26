import { neutraliseFromRegent, type ChatState } from '@shared/domain/chat'
import { PROVIDER_IDS, UUID_RE, asAccountId, asSessionId, type SessionId, type SessionProvider } from '@shared/domain/ids'
import { UNKNOWN_AGENT_TEXT } from '@shared/domain/provider'
import { IPC } from '@shared/api'
import type { AccountService } from '../accounts/accountService'
import type { ChatService } from '../chat/chatService'
import { ptysOnSession } from '../claude/trackerAccounts'
import { createExec } from '../exec/run'
import { runWithInput } from '../exec/runWithInput'
import { loginShell } from '../exec/loginShell'
import type { ProviderRegistry } from '../providers/registry'
import type { PtyManager } from '../pty/ptyManager'
import { AUTO_CONTINUE_KEY, autoContinueOf } from '@shared/autoContinue'
import { PROVIDERS } from '@shared/providers'
import { effective, type ProviderOptionsMap, type SharedChoices } from '@shared/settings/providerOptions'
import { ignoreErrors } from '@shared/ignoreErrors'
import { fireAndForget } from '../log/fireAndForget'
import { AutoContinue, lastLimitHit, limitInChat } from '../schedule/autoContinue'
import { limitResetInTranscript, sessionFileTail } from '../schedule/limitReset'
import { NO_OS_SCHEDULER, atScheduler, firstAvailable, launchdScheduler, onlyWhile, systemdScheduler, type OsScheduler } from '../schedule/osScheduler'
import { ScheduledJobs } from '../schedule/scheduledJobs'
import { NotNowError, ScheduleService } from '../schedule/scheduleService'
import { createScheduleStore } from '../schedule/scheduleStore'
import type { UsageFeed } from '../statusBar/claudeUsage/usageFeed'
import type { SessionStore } from '../store/sessionStore'
import { PromptRefusedError } from '../terminals/openQuestion'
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
const providerOf = (store: SessionStore, sessionId: SessionId): SessionProvider => store.providers.providerOf(sessionId) ?? 'claude'

/**
 * Where a session's usage limit is said: by the usage of the account it runs under and in the file its program writes,
 * or, for an agent whose sessions Apiary keeps, by its chat. Never by both: each would arm its own "continue".
 */
function limitIsInChat(store: SessionStore, sessionId: SessionId): boolean {
  const provider = providerOf(store, sessionId)
  return provider !== 'unknown' && PROVIDERS[provider].text.historyFolder === null
}

interface LimitSources {
  store: SessionStore
  providers: Pick<ProviderRegistry, 'capabilities'>
  accounts: Pick<AccountService, 'accountOf'>
  usage: Pick<UsageFeed, 'limitResetsAt'>
  chat: { state(sessionId: SessionId): ChatState | null }
}

/** When the limit the session's chat stopped at lifts; null when it did not, or nobody knows. */
function chatLimitLifts(chat: LimitSources['chat'], sessionId: SessionId): number | null {
  const state = chat.state(sessionId)
  return state === null ? null : limitInChat(state)?.resetsAt ?? null
}

/**
 * Whether the session is known to be at its usage limit now: its account's meter or its chat says so, or
 * its file ends in a limit line nobody has answered. False for a provider that reports no reset.
 */
export function atKnownLimit(o: LimitSources, sessionId: SessionId, now = Date.now()): boolean {
  if (!o.providers.capabilities(providerOf(o.store, sessionId)).accounts.limitReset) return false
  if (limitIsInChat(o.store, sessionId)) return (chatLimitLifts(o.chat, sessionId) ?? 0) > now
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
  service: { pty: PtyManager; claudeBin: string | null; sendPrompt(ptyId: string, text: string): Promise<void>; usage: UsageFeed; providers: Pick<ProviderRegistry, 'capabilities'> }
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
    os: o.os === null ? NO_OS_SCHEDULER : onlyWhile(osSchedulerFor({ platform: process.platform, script: jobs.script, homeDir: o.os.homeDir, uid: process.getuid?.() ?? 0 }), () => jobs.installable),
    jobs,
    session: (sessionId) => {
      if (o.isRestricted(sessionId)) throw new Error(RESTRICTED_NOTE)
      const found = o.store.getSession(sessionId)
      if (found === null || found.cwd === null) throw new Error(`Unknown session: ${sessionId}`)
      if (found.provider === 'unknown') throw new Error(UNKNOWN_AGENT_TEXT)
      return { cwd: found.cwd, account: accountOf(sessionId), provider: found.provider }
    },
    capabilities: (provider) => o.service.providers.capabilities(provider),
    launch: (account) => ({
      claudeBin: o.service.claudeBin ?? 'claude',
      shell: loginShell(),
      env: o.accounts.launchEnv(o.accounts.resolve(asAccountId(account))),
      ...(o.model !== undefined ? { model: o.model } : {}),
    }),
    deliver: guardedDelivery(o.isRestricted, (sessionId, text) => deliver({ ...o, configRoot, providerOf: (id) => providerOf(o.store, id) }, sessionId, text)),
    limitResetsAt: (sessionId) => {
      if (!o.service.providers.capabilities(providerOf(o.store, sessionId)).accounts.limitReset) return null
      if (limitIsInChat(o.store, sessionId)) {
        const at = chatLimitLifts(o.chat, sessionId)
        return at === null ? null : { at, source: 'transcript' }
      }
      const usage = o.service.usage.limitResetsAt(o.accounts.accountOf(sessionId))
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

/** What auto continue is told of. */
interface AutoContinueEars {
  chatChanged(chat: ChatState): Promise<void>
  fileChanged(sessionId: SessionId, file: string): Promise<void>
  sessionRemoved(sessionId: SessionId): Promise<void>
}

type AutoContinueSettings = SharedChoices & { providerOptions: ProviderOptionsMap }

/**
 * Auto continue over the scheduled messages: on for a session when its chat says so, else when its
 * agent's setting does (`effective`), and never for an agent that does not say when its limit lifts. A settings change
 * re-checks the pending ones.
 */
export function createAutoContinue(o: {
  schedules: ScheduleService
  store: SessionStore
  providers: Pick<ProviderRegistry, 'capabilities'>
  chat: Pick<ChatService, 'state' | 'onState'>
  settings: { get(): AutoContinueSettings; onChange(fn: (next: AutoContinueSettings, prev: AutoContinueSettings) => void): unknown }
  library: { snapshot(): { state: { chatSettings: Record<string, Record<string, boolean> | undefined> } }; onChange(fn: () => void): unknown }
}): AutoContinueEars {
  const auto = new AutoContinue({
    enabled: (sessionId) => o.providers.capabilities(providerOf(o.store, sessionId)).accounts.limitReset && autoContinueOf(
      o.library.snapshot().state.chatSettings[sessionId]?.[AUTO_CONTINUE_KEY], effective(o.settings.get(), providerOf(o.store, sessionId), 'autoContinue'),
    ).on,
    schedules: o.schedules,
    readTail: (file) => ignoreErrors(() => sessionFileTail(file), 'a session file that is gone') ?? '',
  })
  o.settings.onChange((next, prev) => {
    if (PROVIDER_IDS.some((id) => effective(next, id, 'autoContinue') !== effective(prev, id, 'autoContinue'))) fireAndForget(auto.review(), 'schedule')
  })
  o.library.onChange(() => { fireAndForget(auto.review(), 'schedule') })
  const chatChanged = (chat: ChatState): Promise<void> => (limitIsInChat(o.store, chat.sessionId) ? auto.chatChanged(chat) : Promise.resolve())
  o.chat.onState((chat) => { fireAndForget(chatChanged(chat), 'schedule') })
  return {
    chatChanged,
    fileChanged: (sessionId, file) => {
      if (!limitIsInChat(o.store, sessionId)) return auto.transcriptChanged(sessionId, file)
      // A new chat can meet its limit before its session is listed, and nothing can be scheduled into it until then.
      const chat = o.chat.state(sessionId)
      return chat === null ? Promise.resolve() : auto.chatChanged(chat)
    },
    sessionRemoved: (sessionId) => auto.sessionRemoved(sessionId),
  }
}

/**
 * Where the session watcher and session removal reach auto continue, which is built after them
 * (with the schedules); before `attach` they reach nothing.
 */
export function autoContinueSlot(): {
  attach: (auto: AutoContinueEars) => void
  filesChanged: (paths: string[]) => void
  sessionRemoved: (id: SessionId) => void
} {
  let auto: AutoContinueEars | null = null
  return {
    attach: (a) => { auto = a },
    filesChanged: (paths) => {
      for (const path of paths) {
        const sessionId = sessionOfFile(path)
        if (sessionId !== null && auto !== null) fireAndForget(auto.fileChanged(sessionId, path), 'schedule')
      }
    },
    sessionRemoved: (id) => { if (auto !== null) fireAndForget(auto.sessionRemoved(id), 'schedule') },
  }
}

/**
 * Sends a scheduled message the way the person would: into the session's running chat (queued if
 * it is busy, as the composer does), else typed into its terminal's claude, else its chat started
 * headlessly — which takes a terminal's claude over, one process per session — and sent.
 * `NotNowError` while a question is open in that terminal, with nothing typed.
 */
async function deliver(
  o: { chat: ChatService; service: { pty: PtyManager; sendPrompt(ptyId: string, text: string): Promise<void> }; configRoot: string; accounts: AccountService; model: string | undefined; providerOf: (id: SessionId) => SessionProvider },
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
  if (terminal !== undefined) {
    try {
      await o.service.sendPrompt(terminal, text)
    } catch (error) {
      if (error instanceof PromptRefusedError && !error.typed) throw new NotNowError(error.message)
      throw error
    }
    return
  }
  await o.chat.start(sessionId, { takeOver: true, ...(o.model !== undefined ? { model: o.model } : {}) })
  o.chat.send(sessionId, text)
}
