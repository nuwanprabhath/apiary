/**
 * The one list of agents in main, and what each is built from. A new one is added here, in its own folder and in
 * `shared/providers/`; everything else goes over the registry (`agentsNotNamed.test.ts`).
 */
import type { ProviderId } from '@shared/domain/ids'
import type { LaunchAccounts } from '../accounts/accountService'
import { createClaudeChat, type ClaudeChatDeps } from '../chat/claudeChat'
import { createClaudeHandover } from '../chat/claudeHandover'
import { chatStartMode } from '../chat/startMode'
import type { ClaudeOneShot } from '../claude/claudeOneShot'
import { createAntigravityAdapter } from '../providers/antigravity'
import { createClaudeAdapter, type ClaudeAdapterDeps } from '../providers/claude/claudeAdapter'
import type { ClaudeLaunchDeps } from '../providers/claude/claudeLaunch'
import { createCodexAdapter } from '../providers/codex'
import { createOpenCodeAdapter } from '../providers/opencode'
import type { ProviderRegistry } from '../providers/registry'
import { projectsDir } from '../sources/claudeProjects'
import type { SessionSource } from '../sources/sessionSource'
import { createClaudeMeter, type ClaudeMeterDeps } from '../statusBar/claudeUsage/meter'
import type { UsageProgram } from '../statusBar/claudeUsage/usageCommand'
import type { UsageFeed } from '../statusBar/claudeUsage/usageFeed'
import type { MetersInput } from './meters'
import { foundProgram, type MakeAgent, type Providers } from './providersContainer'

/** What only Claude's parts need of the rest of main. */
export interface ClaudeWorld extends Pick<ClaudeChatDeps, 'spawn'>, Pick<ClaudeLaunchDeps, 'configRootFor'>, Pick<ClaudeAdapterDeps, 'running'> {
  source: SessionSource
  accounts: LaunchAccounts
  configRoot: string
  bin: () => string | null
  /** A fresh runner on each call. */
  oneShot: () => ClaudeOneShot
  endRuns: () => Promise<void>
  usage: Pick<UsageFeed, 'reported'>
}

export function builtInAgents({ source, accounts, configRoot, bin, oneShot, endRuns, spawn, configRootFor, running, usage }: ClaudeWorld): Record<ProviderId, MakeAgent> {
  const claudeBin = (): string | undefined => bin() ?? undefined
  return {
    claude: ({ searchPath, isolation }) => createClaudeAdapter({
      source, accounts, oneShot, searchPath, running, endRuns,
      chat: createClaudeChat({
        claudeBin, accounts, spawn, onLimits: (account, limits) => { usage.reported(account, limits) },
        ...(isolation !== null ? { isolation } : {}),
      }),
      handover: createClaudeHandover({ accounts, oneShot }),
      launch: { claudeBin, accounts, configRootFor },
      ownStartMode: (cwd) => chatStartMode(configRoot, cwd),
    }),
    antigravity: createAntigravityAdapter,
    codex: createCodexAdapter,
    opencode: createOpenCodeAdapter,
  }
}

/** The meters that are more than what an adapter's `usage` reports. */
export function ownMeters(
  deps: Omit<ClaudeMeterDeps, 'consent' | 'program'> & { program: UsageProgram }, providers: Pick<Providers, 'registry' | 'onStateChanged'>,
): MetersInput['own'] {
  return { claude: (consent) => createClaudeMeter({ ...deps, consent, program: { ...deps.program, ...foundProgram('claude', providers) } }) }
}

/** The folders whose session files are watched: Claude's first, then the journals. */
export function watchedDirs(registry: ProviderRegistry, configRoot: string): [string, ...string[]] {
  return [projectsDir(configRoot), ...registry.journalDirs()]
}
