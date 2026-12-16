import { IPC } from '@shared/api'
import { PlaybookService } from '../playbooks/playbookService'
import { createPlaybookStore } from '../playbooks/playbookStore'
import type { Escalate } from '../playbooks/escalateTool'
import { createPlaybookServer,type PlaybookServer } from '../playbooks/playbookServer'
import { createPlaybookLaunch, type PlaybookLauncher } from '../playbooks/playbookLaunch'
import { broadcast } from '../windows/broadcast'
import type { ContainerPaths } from './containerPaths'

export interface PlaybooksParts {
  service: PlaybookService
  /** The playbooks MCP server; `launch` starts it with the first session given playbooks and stops it with the last. */
  server: PlaybookServer
  /** Asked before every claude start; told of every exit (`servicesContainer.ts`); disposed at quit. */
  launch: PlaybookLauncher
}

/**
 * Playbooks: the `playbooks.json` store and the service over it, which tells every window when
 * they change, the MCP server and the launch flags. Built by `createContainer` and the contract
 * loopback alike. `keysOn` and `cwdOf` are read late: the ptys and the store are built after this.
 */
export function createPlaybooks(o: {
  paths: Pick<ContainerPaths, 'playbooksFile' | 'playbookSessionsDir'>
  version: string
  /** What a session's `escalate_to_regent` calls (`escalationsContainer.ts`). */
  escalate?: Escalate
  keysOn?: (sessionId: string) => string[]
  cwdOf?: (sessionId: string) => string | null
  /** Read late: the session driver is built after this. */
  drivenByRegent?: (sessionId: string) => boolean
}): PlaybooksParts {
  const service = new PlaybookService({ store: createPlaybookStore(o.paths.playbooksFile) })
  service.onChange(() => { broadcast(IPC.playbooksChanged) })
  const server = createPlaybookServer({ source: service, version: o.version, ...(o.escalate !== undefined ? { escalate: o.escalate } : {}), ...(o.drivenByRegent !== undefined ? { drivenByRegent: o.drivenByRegent } : {}) })
  const launch = createPlaybookLaunch({
    server, playbooks: service, dir: o.paths.playbookSessionsDir,
    ...(o.keysOn !== undefined ? { keysOn: o.keysOn } : {}),
    ...(o.cwdOf !== undefined ? { cwdOf: o.cwdOf } : {}),
  })
  return { service, server, launch }
}
