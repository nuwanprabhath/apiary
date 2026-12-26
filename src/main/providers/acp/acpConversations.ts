/** How an ACP agent is started and greeted, and the conversations it keeps: listed and loaded through a short-lived process. */
import { randomUUID } from 'node:crypto'
import { homedir } from 'node:os'
import type { NormalizedChatEvent } from '@shared/domain/chatEvents'
import type { ProviderId } from '@shared/domain/ids'
import type { ProviderCapabilities } from '@shared/domain/provider'
import type { TranscriptMessage } from '@shared/domain/transcript'
import { notReadyText, PROVIDERS } from '@shared/providers'
import { isRecord } from '@shared/guards'
import type { ProcessIsolation } from '../../exec/processIsolation'
import type { SessionSource } from '../../sources/sessionSource'
import type { EngineStates, SessionJournal } from '../journal/types'
import type { AgentConversation, AgentConversations } from '../agent'
import type { ShortLivedRuns } from '../program/shortLivedRuns'
import type { ProviderReport } from '../types'
import { AcpClient, type AcpClientDeps } from './acpClient'
import { startAcp, type AcpStart } from './acpProcess'
import type { AgentProcess } from '../program/agentProgram'
import type { AcpDialect, AcpReader } from './dialect'

/** How the agent is started, shared by the chat and by these. */
export interface AcpStartDeps {
  binary: () => string | null
  /** False under `APIARY_NO_PATH_PROVIDERS`. */
  searchPath: boolean
  isolation: ProcessIsolation | null
  /** `startAcp`, unless a test stands in for the program. */
  start?: (start: AcpStart) => AgentProcess | Promise<AgentProcess>
}

/** `at.owner` names the process scope. */
export async function startAcpClient(
  dialect: AcpDialect, deps: AcpStartDeps, at: Pick<AcpStart, 'cwd' | 'owner' | 'mode'>, handlers: Omit<AcpClientDeps, 'transport'> = {},
): Promise<{ process: AgentProcess; client: AcpClient }> {
  const process = await (deps.start ?? startAcp)({ dialect, binary: deps.binary(), noPathSearch: !deps.searchPath, isolation: deps.isolation, ...at })
  return { process, client: new AcpClient({ transport: process.transport, ...handlers }) }
}

export interface AcpChatDeps extends AcpStartDeps {
  journal: SessionJournal
  source: Pick<SessionSource, 'transcriptPathFor'>
  engine: EngineStates
  /** What the program said about itself: `signed-out`, its models, what it cannot do. */
  report: (seen: ProviderReport) => void
  now: () => number
}

/** The program can only narrow what Apiary knows of it. */
function narrowed(id: ProviderId, initialized: unknown): ProviderCapabilities {
  const agent = isRecord(initialized) && isRecord(initialized.agentCapabilities) ? initialized.agentCapabilities : {}
  const load = agent.loadSession === true
  const list = isRecord(agent.sessionCapabilities) && agent.sessionCapabilities.list !== undefined
  const base = PROVIDERS[id].capabilities
  return { ...base, sessions: { ...base.sessions, import: base.sessions.import && load && list, changeSurface: base.sessions.changeSurface && load } }
}

/** Forms, and what the agent's reader takes: no files and no terminal are ever offered. */
export function greet({ offers }: AcpDialect, client: AcpClient): Promise<unknown> {
  return client.request('initialize', { protocolVersion: 1, clientCapabilities: { elicitation: { form: {} }, ...offers }, clientInfo: { name: 'apiary', title: 'Apiary', version: '1' } })
}

/** Greets the program and answers with its version. One that is too old is reported and refused, before it is asked for anything. */
export async function greeted(dialect: AcpDialect, client: AcpClient, report: (seen: ProviderReport) => void): Promise<string | null> {
  const initialized = await greet(dialect, client)
  const agent = isRecord(initialized) && isRecord(initialized.agentInfo) ? initialized.agentInfo : {}
  const version = typeof agent.version === 'string' ? agent.version : null
  report({ capabilities: narrowed(dialect.id, initialized), version })
  const readiness = dialect.readinessOf(version)
  if (readiness === 'ready') return version
  report({ readiness })
  throw new Error(dialect.refusedVersionText(version))
}

/** A load's replay, gathered into whole messages; what is not a message is handed back. */
export class Replay {
  private readonly updates: AcpReader
  private readonly gathered = new Map<string, TranscriptMessage>()

  constructor(dialect: Pick<AcpDialect, 'reader'>, private readonly nativeId: () => string) {
    this.updates = dialect.reader({ replay: true, nativeId: this.nativeId, newId: randomUUID, now: () => 0 })
  }

  private keep(events: NormalizedChatEvent[]): NormalizedChatEvent[] {
    return events.filter((e) => {
      if (e.type === 'message') this.gathered.set(e.message.uuid, e.message)
      return e.type !== 'message' && e.type !== 'thinking-delta'
    })
  }

  hear(params: Record<string, unknown>): NormalizedChatEvent[] {
    return this.keep(this.updates.hear(params))
  }

  notes(): string[] {
    return this.updates.takeNotes()
  }

  title(): string | null {
    return this.updates.takeTitle()
  }

  messages(): TranscriptMessage[] {
    this.keep(this.updates.flush())
    return [...this.gathered.values()]
  }
}

/** A list the agent pages without end stops here. */
const MAX_PAGES = 100

function listed(entry: unknown, untitled: RegExp | null): AgentConversation[] {
  if (!isRecord(entry) || typeof entry.sessionId !== 'string' || typeof entry.cwd !== 'string') return []
  const updatedAtMs = typeof entry.updatedAt === 'string' ? Date.parse(entry.updatedAt) : NaN
  return [{
    nativeId: entry.sessionId,
    cwd: entry.cwd,
    title: typeof entry.title === 'string' && entry.title !== '' && untitled?.test(entry.title) !== true ? entry.title : null,
    updatedAtMs: Number.isNaN(updatedAtMs) ? 0 : updatedAtMs,
  }]
}

export interface AcpConversationsDeps extends AcpStartDeps, Pick<AcpChatDeps, 'report'> {
  shortLived: ShortLivedRuns
  /** `list` and `load` start nothing while this is false. */
  isOn: () => boolean
}

export function createAcpConversations(dialect: AcpDialect, deps: AcpConversationsDeps): AgentConversations {
  /** Run from the home folder: a conversation's own may be gone, and a process cannot start there. */
  function asking<T>(owner: string, onUpdate: (params: Record<string, unknown>) => void, ask: (client: AcpClient) => Promise<T>): Promise<T> {
    const start = async () => {
      const { process, client } = await startAcpClient(dialect, deps, { cwd: homedir(), owner, mode: 'manual' }, {
        onNotification: (method, params) => { if (method === 'session/update' && isRecord(params)) onUpdate(params) },
      })
      return { client, stop: () => process.stop() }
    }
    return deps.shortLived.use(start, async ({ client }) => {
      await greeted(dialect, client, deps.report)
      return ask(client)
    })
  }

  return {
    list: () => {
      if (!deps.isOn()) return Promise.resolve([])
      return asking('list', () => {}, async (client) => {
        const found: AgentConversation[] = []
        let cursor: string | undefined
        for (let page = 0; page < MAX_PAGES; page++) {
          const answer = await client.request('session/list', cursor === undefined ? {} : { cursor }, { timeoutMs: dialect.limits.listMs })
          if (!isRecord(answer) || !Array.isArray(answer.sessions)) break
          found.push(...answer.sessions.filter((s) => dialect.isConversation(s)).flatMap((s) => listed(s, dialect.untitled)))
          if (typeof answer.nextCursor !== 'string') break
          cursor = answer.nextCursor
        }
        return found
      })
    },
    load: (nativeId, cwd) => {
      if (!deps.isOn()) return Promise.reject(new Error(notReadyText(dialect.id, 'off')))
      const replay = new Replay(dialect, () => nativeId)
      return asking('load', (params) => { replay.hear(params) }, async (client) => {
        await client.request('session/load', { sessionId: nativeId, cwd, mcpServers: [] }, { timeoutMs: dialect.limits.replayMs })
        return replay.messages()
      })
    },
  }
}
