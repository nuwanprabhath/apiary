/** The conversations agy keeps: listed and loaded through a short-lived `agy acp`. */
import { randomUUID } from 'node:crypto'
import { homedir } from 'node:os'
import { asSessionId, type SessionId } from '@shared/domain/ids'
import type { NormalizedChatEvent } from '@shared/domain/chatEvents'
import { PROVIDER_CAPABILITIES, type ProviderCapabilities } from '@shared/domain/provider'
import type { TranscriptMessage } from '@shared/domain/transcript'
import { isRecord } from '@shared/guards'
import type { ProcessIsolation } from '../../exec/processIsolation'
import { AcpClient, type AcpClientDeps } from '../acp/acpClient'
import { startAcp, type AcpProcess, type AcpStart } from '../acp/acpProcess'
import type { SessionSource } from '../../sources/sessionSource'
import type { EngineState, SessionJournal } from '../journal/types'
import type { ProviderReport } from '../registry'
import type { ListedConversation, ProviderConversations } from '../types'
import { AcpUpdates } from './acpEvents'
import type { ShortLivedAgy } from './shortLived'

/** How agy is started, shared by the chat and by these. */
export interface AgyStartDeps {
  binary: () => string | null
  /** False under `APIARY_NO_PATH_PROVIDERS`. */
  searchPath: boolean
  isolation: ProcessIsolation | null
  /** `startAcp`, unless a test stands in for the program. */
  start?: (start: AcpStart) => AcpProcess
}

export function startAgy(deps: AgyStartDeps, cwd: string, owner: string, handlers: Omit<AcpClientDeps, 'transport'> = {}): { process: AcpProcess; client: AcpClient } {
  const process = (deps.start ?? startAcp)({ binary: deps.binary(), noPathSearch: !deps.searchPath, cwd, owner, isolation: deps.isolation })
  return { process, client: new AcpClient({ transport: process.transport, ...handlers }) }
}

/** What Apiary keeps of a conversation agy forgets (`session_engine`). */
export interface EngineStates {
  of(sessionId: SessionId): EngineState | null
  update(sessionId: SessionId, patch: Partial<EngineState>): void
}

export interface AntigravityChatDeps extends AgyStartDeps {
  journal: SessionJournal
  journals: Pick<SessionSource, 'transcriptPathFor'>
  engine: EngineStates
  /** What the program said about itself: `signed-out`, its models, what it cannot do. */
  report: (seen: ProviderReport) => void
  now: () => number
}

/** `agy` can only narrow what Apiary knows of it. */
export function narrowed(initialized: unknown): ProviderCapabilities {
  const agent = isRecord(initialized) && isRecord(initialized.agentCapabilities) ? initialized.agentCapabilities : {}
  const load = agent.loadSession === true
  const list = isRecord(agent.sessionCapabilities) && agent.sessionCapabilities.list !== undefined
  const base = PROVIDER_CAPABILITIES.antigravity
  return { ...base, sessions: { ...base.sessions, import: base.sessions.import && load && list, changeSurface: base.sessions.changeSurface && load } }
}

/** Forms only: no files and no terminal are ever offered. */
export function initializeAgy(client: AcpClient): Promise<unknown> {
  return client.request('initialize', { protocolVersion: 1, clientCapabilities: { elicitation: { form: {} } }, clientInfo: { name: 'apiary', title: 'Apiary', version: '1' } })
}

/** A load's replay, gathered into whole messages; what is not a message is handed back. */
export class Replay {
  private readonly updates = new AcpUpdates({ replay: true, newId: randomUUID, now: () => 0 })
  private readonly gathered = new Map<string, TranscriptMessage>()

  private keep(events: NormalizedChatEvent[]): NormalizedChatEvent[] {
    return events.filter((e) => {
      if (e.type === 'message') this.gathered.set(e.message.uuid, e.message)
      return e.type !== 'message' && e.type !== 'thinking-delta'
    })
  }

  update(update: unknown): NormalizedChatEvent[] {
    return this.keep(this.updates.update(update))
  }

  title(): string | null {
    return this.updates.takeTitle()
  }

  messages(): TranscriptMessage[] {
    this.keep(this.updates.flush())
    return [...this.gathered.values()]
  }
}

const LIST_LIMIT_MS = 30_000
const LOAD_LIMIT_MS = 90_000
/** A list agy pages without end stops here. */
const MAX_PAGES = 100

function listed(entry: unknown): ListedConversation[] {
  if (!isRecord(entry) || typeof entry.sessionId !== 'string' || typeof entry.cwd !== 'string') return []
  const updatedAtMs = typeof entry.updatedAt === 'string' ? Date.parse(entry.updatedAt) : NaN
  return [{
    sessionId: asSessionId(entry.sessionId),
    cwd: entry.cwd,
    title: typeof entry.title === 'string' && entry.title !== '' ? entry.title : null,
    updatedAtMs: Number.isNaN(updatedAtMs) ? 0 : updatedAtMs,
  }]
}

export interface AntigravityConversationsDeps extends AgyStartDeps {
  shortLived: ShortLivedAgy
  /** `list` and `load` start nothing while this is false. */
  isOn: () => boolean
}

export function createAntigravityConversations(deps: AntigravityConversationsDeps): ProviderConversations {
  /** Run from the home folder: a conversation's own may be gone, and a process cannot start there. */
  function asking<T>(owner: string, onUpdate: (update: unknown) => void, ask: (client: AcpClient) => Promise<T>): Promise<T> {
    const start = () => {
      const { process, client } = startAgy(deps, homedir(), owner, {
        onNotification: (method, params) => { if (method === 'session/update' && isRecord(params)) onUpdate(params.update) },
      })
      return { client, stop: () => process.stop() }
    }
    return deps.shortLived.use(start, async ({ client }) => {
      await initializeAgy(client)
      return ask(client)
    })
  }

  return {
    list: () => {
      if (!deps.isOn()) return Promise.resolve([])
      return asking('list', () => {}, async (client) => {
        const found: ListedConversation[] = []
        let cursor: string | undefined
        for (let page = 0; page < MAX_PAGES; page++) {
          const answer = await client.request('session/list', cursor === undefined ? {} : { cursor }, { timeoutMs: LIST_LIMIT_MS })
          if (!isRecord(answer) || !Array.isArray(answer.sessions)) break
          found.push(...answer.sessions.flatMap(listed))
          if (typeof answer.nextCursor !== 'string') break
          cursor = answer.nextCursor
        }
        return found
      })
    },
    load: (sessionId, cwd) => {
      if (!deps.isOn()) return Promise.reject(new Error('Antigravity is switched off in Settings → Providers'))
      const replay = new Replay()
      return asking(sessionId, (update) => { replay.update(update) }, async (client) => {
        await client.request('session/load', { sessionId, cwd, mcpServers: [] }, { timeoutMs: LOAD_LIMIT_MS })
        return replay.messages()
      })
    },
  }
}
