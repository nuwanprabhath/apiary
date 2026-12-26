import type { ResidentConfig, ResidentMessage, ResidentTurnOrigin, ToolRefused } from '@shared/domain/residents'
import type { ReportedLimits } from '../chat/rateLimits'
import type { LoginShellSpawn } from '../exec/spawnLoginShell'
import type { DeathCause, ProcessIsolation } from '../exec/processIsolation'
import type { ResidentKind } from './kinds'
import type { McpServer } from './mcp/server'
import type { ToolDeps } from './mcp/toolKit'
import { ResidentChat } from './residentChat'
import { residentLaunch } from './residentLaunch'
import { ResidentSpace } from './residentSpace'
import type { Resident } from './residentStatus'

/** What a running claude was started with: a change to any of it restarts the claude once idle. */
export const launchKey = (c: ResidentConfig): string =>
  `${c.model}\n${c.name}\n${c.permissionMode}\n${String(c.cycleEveryMinutes)}\n${JSON.stringify(c.options)}`

/** What a new resident and its chat reach of the service. */
export interface ResidentHost {
  root: string
  kind: ResidentKind
  server: McpServer
  claudeBin: () => string | undefined
  launchEnv: () => Record<string, string>
  /** For a session's title, and whether a provider besides Claude is switched on. */
  tools: Pick<ToolDeps, 'session' | 'providers'>
  now: () => Date
  spawn: LoginShellSpawn | undefined
  isolation: ProcessIsolation | undefined
  onKilled: (r: Resident, cause: DeathCause) => void
  /** Records what starts a turn where a kind's turn guard reads it (`main/proactive/turnGuard.ts`); undefined where nothing guards. */
  writeTurnOrigin: (spaceDir: string, origin: ResidentTurnOrigin) => void
  onMessage: (r: Resident, message: ResidentMessage) => void
  onActivity: (r: Resident) => void
  onTurnEnded: (r: Resident, origin: ResidentTurnOrigin, text: string, quiet: string | null, loginRefused: boolean) => void
  /** A resident's claude reported the default account's limits. */
  onLimits: (limits: ReportedLimits) => void
  onToolError: (r: Resident, e: ToolRefused) => void
}

/** A resident record for `config`, with its space and its chat (not started). */
export function createResident(config: ResidentConfig, host: ResidentHost): Resident {
  const { kind, server } = host
  const space = new ResidentSpace(host.root, config.id)
  // The chat's callbacks read the live config through this object, which becomes the resident.
  const resident: Omit<Resident, 'chat'> = {
    config, kind, space, launchedAs: null, permissions: null, nextCycleAt: null, cycleEvery: null, ready: Promise.resolve(),
    preparedFor: null, preparing: false, actions: [], turnSeq: 0, holds: [], permissionsKey: '', cycleSkipLogged: null,
  }
  const chat = new ResidentChat({
    space, guarded: kind.turnGuard === true,
    name: () => resident.config.name,
    claudeBin: host.claudeBin,
    env: async () => ({ ...host.launchEnv(), ...((await kind.env?.(resident.config, space.dir)) ?? {}) }),
    titleOf: (sessionId) => host.tools.session(sessionId)?.title ?? null,
    launch: async () => {
      await resident.ready
      const url = await server.start()
      resident.launchedAs = launchKey(resident.config)
      const mcpConfig = space.writeMcpConfig(url, server.issueToken(config.id))
      const started = residentLaunch(kind, resident.config, space.dir, mcpConfig, host.now(), host.tools.providers?.several() === true)
      resident.permissions = started.permissions
      return started.launch
    },
    onMessage: (message) => { host.onMessage(created, message) },
    onActivity: () => { host.onActivity(created) },
    onTurnEnded: (origin, text, quiet, loginRefused) => { host.onTurnEnded(created, origin, text, quiet, loginRefused) },
    onTurnStarting: (origin) => { if (kind.turnGuard === true) host.writeTurnOrigin(space.dir, origin) },
    onKilled: (cause) => { host.onKilled(created, cause) },
    onLimits: host.onLimits,
    onToolError: (e) => { host.onToolError(created, e) },
    ...(host.spawn !== undefined ? { spawn: host.spawn } : {}),
    ...(host.isolation !== undefined ? { isolation: { isolation: host.isolation, residentId: config.id } } : {}),
  })
  const created: Resident = Object.assign(resident, { chat })
  return created
}
