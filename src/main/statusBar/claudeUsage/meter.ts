/** Claude's meter over the installed Claude Code, or over the numbers a screenshot is given. */
import type { StatusBarPlugin } from '../types'
import { createClaudeUsagePlugin, type UsageAccounts } from './plugin'
import { usageStandIn } from './standIn'
import { createUsageCommand, type UsageProgram, type UsageSource } from './usageCommand'
import type { UsageFeed } from './usageFeed'

export interface ClaudeMeterDeps {
  /** Claude Code's config root, for the transcripts. */
  configRoot: string
  program: UsageProgram & Pick<UsageSource, 'found' | 'looked' | 'version'> & { onFoundChanged: (fn: () => void) => () => void }
  /** The accounts the meter follows; null where there are none (a test harness). */
  accounts: UsageAccounts | null
  /** Asked before anything is sent. */
  consent: { allowed: () => boolean; onChanged: (fn: () => void) => () => void }
  feed: UsageFeed
  /** Test-only: what the meter shows instead of asking Claude Code. */
  fakeUsage: string | undefined
}

function askingClaudeCode({ program: { onFoundChanged, ...program }, accounts, consent }: ClaudeMeterDeps): UsageSource {
  return createUsageCommand({
    ...program,
    launchEnv: (id) => accounts?.launchEnv(id) ?? {},
    allowed: consent.allowed,
    onAllowedChanged: (fn) => {
      const offs = [consent.onChanged(fn), onFoundChanged(fn)]
      return () => { for (const off of offs) off() }
    },
  })
}

export function createClaudeMeter(deps: ClaudeMeterDeps): StatusBarPlugin {
  const { configRoot, accounts, feed, fakeUsage } = deps
  return createClaudeUsagePlugin({ configRoot, accounts, feed, usage: fakeUsage !== undefined ? usageStandIn(fakeUsage) : askingClaudeCode(deps) })
}
