/** How a Claude terminal is started and read: the command lines of `pty/resumeCommand.ts` under the session's account. */
import { join } from 'node:path'
import type { AccountId } from '@shared/domain/ids'
import { ptyInfoOf, readSessionFileSync } from '../../claude/claudeSessionFile'
import { buildNewSessionCommand, buildResumeCommand, claudePolicy } from '../../pty/resumeCommand'
import type { AgentLaunch, AgentTerminalRequest } from '../agent'
import type { ProviderAccounts, TerminalLaunch } from '../types'

export interface ClaudeLaunchDeps {
  claudeBin: () => string | undefined
  accounts: ProviderAccounts
  /** The Claude config folder an account's program writes in. */
  configRootFor: (account: AccountId) => string
}

function terminalLaunch(deps: ClaudeLaunchDeps, request: AgentTerminalRequest): TerminalLaunch {
  const { extra, ...rest } = request
  const { intent, account } = rest
  const policy = rest.policy === null ? null : claudePolicy(rest.policy)
  // Without one the program would run, silently, under the main login.
  if (account === null) throw new Error('A Claude terminal starts under an account')
  // Its command has no place for them, so they would be dropped without a word.
  if (policy !== null && intent.kind === 'new') throw new Error('A new Claude terminal cannot be restricted')
  const options = { claudeBin: deps.claudeBin(), ...(policy !== null ? { policy } : {}) }
  const command = intent.kind === 'new'
    ? buildNewSessionCommand(options, extra ?? undefined)
    : buildResumeCommand(intent.nativeId, { ...options, fork: intent.kind === 'fork' }, extra ?? undefined)
  return { command, env: { ...deps.accounts.launchEnv(account), ...policy?.env } }
}

export function createClaudeLaunch(deps: ClaudeLaunchDeps): AgentLaunch {
  return {
    terminal: (request) => terminalLaunch(deps, request),
    sessionOf: ({ pid, account }) => {
      if (account === null) return null
      const file = readSessionFileSync(join(deps.configRootFor(account), 'sessions'), pid)
      if (file === null) return null
      const { sessionId, ...info } = ptyInfoOf(file)
      return { ...info, nativeId: sessionId }
    },
  }
}
