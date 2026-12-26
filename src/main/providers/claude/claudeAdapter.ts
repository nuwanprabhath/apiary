/**
 * Claude as a provider: parts that exist already, collected. The chat and the handover writer live
 * in `chat/`, which `providers/` must not import, so they are passed in.
 */
import { UUID_RE } from '@shared/domain/ids'
import type { ElsewhereStatus, SessionPlace } from '@shared/domain/chat'
import type { LiveClaude } from '../../claude/live/liveSessionDetector'
import { CLAUDE_ENV } from '../../exec/envRules'
import type { ProcessTable } from '../../exec/processTable'
import type { SessionSource } from '../../sources/sessionSource'
import type { AgentChat, AgentHandover, AgentProvider, RunningConversation } from '../agent'
import type { OneShot, ProviderAccounts } from '../types'
import { createClaudeLaunch, type ClaudeLaunchDeps } from './claudeLaunch'
import { createClaudeProbe } from './claudeProbe'
import { MAIN_ACCOUNT_ID } from '@shared/domain/accounts'
import { PROVIDERS } from '@shared/providers'

export interface ClaudeAdapterDeps {
  source: SessionSource
  accounts: ProviderAccounts
  oneShot: () => OneShot
  /** Ends what `oneShot`, the notes and the side questions still run, and lets none start after. */
  endRuns: () => Promise<void>
  launch: ClaudeLaunchDeps
  ownStartMode: NonNullable<AgentProvider['ownStartMode']>
  chat: AgentChat
  handover: AgentHandover
  /** Whether `claude` may be looked for on `PATH` when no path is set; no test may reach the real one. */
  searchPath: boolean
  running: (table: ProcessTable) => Promise<LiveClaude[]>
}

const PLACES: Record<string, SessionPlace> = { 'claude-vscode': 'VS Code', cli: 'another terminal' }

const DOING_THERE: Record<NonNullable<LiveClaude['status']>, NonNullable<ElsewhereStatus>> = { busy: 'busy', shell: 'busy', idle: 'idle', waiting: 'waiting' }

const conversationOf = ({ sessionId, pid, own, entrypoint, status }: LiveClaude): RunningConversation => (
  { nativeId: sessionId, pid, own, where: PLACES[entrypoint ?? ''] ?? 'another program', status: status === null ? null : DOING_THERE[status] })

export function createClaudeAdapter(deps: ClaudeAdapterDeps): AgentProvider {
  const looking = createClaudeProbe({
    claudeBin: deps.launch.claudeBin, searchPath: deps.searchPath, env: () => deps.accounts.launchEnv(MAIN_ACCOUNT_ID),
  })
  return {
    id: 'claude',
    capabilities: PROVIDERS.claude.capabilities,
    nativeId: UUID_RE,
    env: CLAUDE_ENV,
    source: deps.source,
    journal: null,
    screen: PROVIDERS.claude.screen,
    launch: createClaudeLaunch(deps.launch),
    chat: deps.chat,
    conversations: null,
    accounts: deps.accounts,
    ownStartMode: deps.ownStartMode,
    oneShot: deps.oneShot,
    handover: deps.handover,
    processes: { scan: async (table) => (await deps.running(table)).map(conversationOf) },
    usage: null,
    probe: looking.probe,
    close: async () => { await Promise.all([looking.close(), deps.endRuns()]) },
  }
}
