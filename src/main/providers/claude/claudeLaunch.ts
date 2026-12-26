/** How a Claude terminal is started and read: the command lines of `pty/resumeCommand.ts` under the session's account. */
import { join } from 'node:path'
import type { AccountId, SessionId } from '@shared/domain/ids'
import type { LaunchAccounts } from '../../accounts/accountService'
import { ptyInfoOf, readSessionFileSync } from '../../claude/claudeSessionFile'
import { buildNewSessionCommand, buildResumeCommand } from '../../pty/resumeCommand'
import type { ProviderLaunch, TerminalLaunch, TerminalRequest } from '../types'

export interface ClaudeLaunchDeps {
  claudeBin: () => string | undefined
  accounts: Pick<LaunchAccounts, 'launchEnv'>
  /** The Claude config folder an account's program writes in. */
  configRootFor: (account: AccountId) => string
  /** A `claude` Apiary did not start has the session open. */
  elsewhere: (sessionId: SessionId) => Promise<boolean>
}

function terminalLaunch(deps: ClaudeLaunchDeps, request: TerminalRequest): TerminalLaunch {
  const { extra, ...rest } = request
  const { intent, account, policy } = rest
  // Without one the program would run, silently, under the main login.
  if (account === null) throw new Error('A Claude terminal starts under an account')
  const options = { claudeBin: deps.claudeBin(), ...(policy !== null ? { policy } : {}) }
  const command = intent.kind === 'new'
    ? buildNewSessionCommand(options, extra ?? undefined)
    : buildResumeCommand(intent.sessionId, { ...options, fork: intent.kind === 'fork' }, extra ?? undefined)
  return { command, env: { ...deps.accounts.launchEnv(account), ...policy?.env } }
}

export function createClaudeLaunch(deps: ClaudeLaunchDeps): ProviderLaunch {
  return {
    terminal: (request) => terminalLaunch(deps, request),
    sessionOf: ({ pid, account }) => {
      if (account === null) return null
      const file = readSessionFileSync(join(deps.configRootFor(account), 'sessions'), pid)
      return file === null ? null : ptyInfoOf(file)
    },
    heldElsewhere: deps.elsewhere,
  }
}
