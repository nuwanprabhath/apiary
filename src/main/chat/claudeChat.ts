/**
 * Claude's chat: a `ChatSession` on the command of `buildChatCommand`, under the session's account.
 * It lives here because `providers/` must not import `chat/`; `app/` hands it to the Claude adapter.
 */
import type { AccountId } from '@shared/domain/ids'
import type { ProcessIsolation } from '../exec/processIsolation'
import type { LoginShellSpawn } from '../exec/spawnLoginShell'
import { log } from '../log/logger'
import type { AgentChat, AgentChatRequest } from '../providers/agent'
import type { ChatSink, ProviderAccounts } from '../providers/types'
import { buildChatCommand, claudePolicy } from '../pty/resumeCommand'
import { ChatSession } from './chatSession'
import type { ReportedLimits } from './rateLimits'

export interface ClaudeChatDeps {
  claudeBin: () => string | undefined
  accounts: ProviderAccounts
  /** Injectable for tests; the chat runs `command` in a login shell, as terminals do. */
  spawn?: LoginShellSpawn
  /** Runs each chat apart from Apiary, so a memory kill takes one chat, not the app (`exec/processIsolation.ts`). */
  isolation?: ProcessIsolation
  onLimits?: (account: AccountId, limits: ReportedLimits) => void
}

function open(deps: ClaudeChatDeps, request: AgentChatRequest, sink: ChatSink): ChatSession {
  const { extra, ...rest } = request
  // Claude takes the id it is given, so its own and Apiary's are one.
  const { sessionId, account, options } = rest
  const policy = rest.policy === null ? null : claudePolicy(rest.policy)
  // Without one the program would run, silently, under the main login.
  if (account === null) throw new Error('A Claude chat starts under an account')
  const command = buildChatCommand(sessionId, {
    claudeBin: deps.claudeBin(), ...options,
    ...(rest.fresh ? { fresh: true } : {}), ...(rest.forkOf !== null ? { forkOf: rest.forkOf } : {}), ...(policy !== null ? { policy } : {}),
  }, extra ?? undefined)
  const isolation = deps.isolation
  return new ChatSession(sessionId, {
    command, program: deps.claudeBin() ?? 'claude', cwd: rest.cwd, env: { ...deps.accounts.launchEnv(account), ...policy?.env },
    spawn: deps.spawn, keepsMode: policy !== null,
    ...(isolation !== undefined ? { isolate: { isolation, owner: { kind: 'chat', ref: sessionId } } } : {}),
  }, (state) => {
    if (state.status === 'exited' && state.error !== null) log.warn('chat', 'exited', { sessionId: state.sessionId, error: state.error })
    sink.changed(state)
  }, (from, to) => { sink.moved(from, to) }, (limits) => { deps.onLimits?.(account, limits) })
}

export function createClaudeChat(deps: ClaudeChatDeps): AgentChat {
  return { open: (request, sink) => open(deps, request, sink), create: null }
}
