/** The one place an ACP agent is started without a terminal. */
import type { ChatPermissionMode } from '@shared/domain/chat'
import type { ProcessIsolation } from '../../exec/processIsolation'
import { spawnLoginShell } from '../../exec/spawnLoginShell'
import { agentProgram, overLines, type AgentProcess } from '../program/agentProgram'
import type { AcpDialect } from './dialect'

export interface AcpStart {
  dialect: Pick<AcpDialect, 'id' | 'env' | 'launch'>
  /** The path set in Settings; null to find the program on the login shell's `PATH`. */
  binary: string | null
  /** `APIARY_NO_PATH_PROVIDERS`: a null `binary` is "not found", with no search. */
  noPathSearch: boolean
  cwd: string
  mode: ChatPermissionMode
  /** Names the process scope: the session, or what else the process is for. */
  owner: string
  isolation: ProcessIsolation | null
  shell?: string
}

export async function startAcp(start: AcpStart): Promise<AgentProcess> {
  const { dialect, isolation, cwd, mode } = start
  const program = agentProgram(dialect.id, start.binary, !start.noPathSearch)
  const { command, env } = await dialect.launch({ program, cwd, mode })
  const shell = spawnLoginShell({
    command,
    program,
    extraEnv: env,
    envRules: dialect.env,
    cwd,
    detached: true,
    settleOn: 'close',
    ...(start.shell !== undefined ? { shell: start.shell } : {}),
    ...(isolation !== null ? { isolate: { isolation, owner: { kind: 'chat', ref: start.owner } } } : {}),
  })
  return overLines(dialect.id, shell)
}
