/**
 * An agent's code, as the rest of main uses it. The one place where Apiary's ids and a program's own meet, and
 * where what no agent may skip is checked: an id its program could not have made, restrictions it cannot enforce, a fork it cannot make.
 */
import { asSessionId, UUID_RE, type ProviderId, type SessionId } from '@shared/domain/ids'
import type { ProviderCapabilities } from '@shared/domain/provider'
import { errorMessage } from '@shared/errors'
import { PROVIDERS } from '@shared/providers'
import { log } from '../log/logger'
import type { AgentChat, AgentConversations, AgentLaunch, AgentProvider } from './agent'
import type { ChatOptions, LaunchPolicy, ListedConversation, ProviderAdapter, ProviderChat, ProviderConversations, ProviderLaunch, RunningSession } from './types'

/** `NativeIds`, the store's half of it. */
export interface SessionIds {
  /** Keeps an id that is new. Throws for one that cannot be kept. */
  sessionIdFor(provider: ProviderId, nativeId: string): SessionId
  /** `sessionIdFor` that keeps nothing: null for a conversation Apiary does not have. For text from outside, a command line for one. */
  knownSession(provider: ProviderId, nativeId: string): SessionId | null
  nativeIdOf(sessionId: SessionId): string
}

export interface AgentAdapterDeps {
  ids: SessionIds
  /** What the agent can do as its running program has it, which may be less than it declares. */
  capabilities: () => ProviderCapabilities
}

/** Both ways between the ids, for one agent. Neither error quotes the id: it is outside text. */
class Names {
  constructor(private readonly agent: Pick<AgentProvider, 'id' | 'nativeId'>, private readonly ids: SessionIds) {}

  private isOwn(nativeId: string): boolean { return this.agent.nativeId?.test(nativeId) ?? true }

  get label(): string { return PROVIDERS[this.agent.id].text.label }

  readonly named = (nativeId: string): SessionId => {
    if (!this.isOwn(nativeId)) throw new Error(`This is not an id ${this.label} gives a conversation`)
    return this.ids.sessionIdFor(this.agent.id, nativeId)
  }

  known(nativeId: string): SessionId | null {
    return this.isOwn(nativeId) ? this.ids.knownSession(this.agent.id, nativeId) : null
  }

  ownOf(sessionId: SessionId): string | null {
    const nativeId = this.ids.nativeIdOf(sessionId)
    return this.isOwn(nativeId) ? nativeId : null
  }

  nativeOf(sessionId: SessionId): string {
    const nativeId = this.ownOf(sessionId)
    if (nativeId === null) throw new Error(`${this.label} has no conversation for this session`)
    return nativeId
  }
}

type Enforce = (policy: LaunchPolicy | null) => void

const OPTION_WORDS: Record<keyof ChatOptions, string> = { permissionMode: 'a permission mode', model: 'a model', effort: 'an effort' }

/** Dropped without a word, a terminal would ask less, or cost more, than was chosen. */
function refuseOptions({ takes = [] }: AgentLaunch, label: string, options: ChatOptions): void {
  for (const key of Object.keys(OPTION_WORDS) as (keyof ChatOptions)[]) {
    if (options[key] !== undefined && !takes.includes(key)) throw new Error(`${label}'s terminal cannot be started with ${OPTION_WORDS[key]}`)
  }
}

function launchOf(launch: AgentLaunch, names: Names, enforce: Enforce): ProviderLaunch {
  return {
    namesSession: launch.newId !== undefined,
    terminal: ({ intent, ...request }) => {
      enforce(request.policy)
      refuseOptions(launch, names.label, request.options ?? {})
      return launch.terminal({ ...request, intent: intent.sessionId === undefined ? { kind: 'new' } : { kind: intent.kind, nativeId: names.nativeOf(intent.sessionId) } })
    },
    newSession: () => {
      const nativeId = launch.newId?.()
      return nativeId === undefined ? null : names.named(nativeId)
    },
    sessionOf: ({ ptyId, pid, account }) => {
      // A terminal opened on a session is keyed by its id; a new one's key is not a session's.
      const openedOn = UUID_RE.test(ptyId) ? names.ownOf(asSessionId(ptyId)) : null
      const on = launch.sessionOf({ pid, account, openedOn })
      if (on === null) return null
      const { nativeId, ...info } = on
      const sessionId = names.known(nativeId)
      return sessionId === null ? null : { ...info, sessionId }
    },
  }
}

function chatPart(chat: AgentChat, names: Names, enforce: Enforce, mayFork: () => boolean): ProviderChat {
  const { named } = names
  const { create } = chat
  const parentOf = (forkOf: SessionId | null): string | null => {
    if (forkOf === null) return null
    const nativeId = names.nativeOf(forkOf)
    if (!mayFork()) throw new Error(`${names.label} cannot fork a conversation`)
    return nativeId
  }
  return {
    open: (request, sink) => {
      enforce(request.policy)
      return chat.open({ ...request, nativeId: names.nativeOf(request.sessionId), forkOf: parentOf(request.forkOf), named }, sink)
    },
    create: create === null ? null : async ({ onNamed, ...request }, sink, closing) => {
      enforce(request.policy)
      const told = (nativeId: string): SessionId => {
        const sessionId = named(nativeId)
        onNamed?.(sessionId)
        return sessionId
      }
      return create({ ...request, forkOf: parentOf(request.forkOf), named: told }, sink, closing)
    },
  }
}

function conversationsOf(id: ProviderId, conversations: AgentConversations, names: Names): ProviderConversations {
  return {
    list: async () => (await conversations.list()).flatMap(({ nativeId, ...about }): ListedConversation[] => {
      try {
        return [{ ...about, sessionId: names.named(nativeId) }]
      } catch (e) {
        log.warn('auto-import', 'could not add a conversation', { provider: id, error: errorMessage(e) })
        return []
      }
    }),
    load: (sessionId, cwd) => conversations.load(names.nativeOf(sessionId), cwd),
  }
}

export function agentAdapter(agent: AgentProvider, { ids, capabilities }: AgentAdapterDeps): ProviderAdapter {
  const { nativeId: _, launch, chat, conversations, handover, processes, ...base } = agent
  const names = new Names(agent, ids)
  const enforce: Enforce = (policy) => {
    if (policy !== null && capabilities().policy !== 'enforced') throw new Error(`${PROVIDERS[agent.id].text.label} cannot be held to this session's restrictions`)
  }
  return {
    ...base,
    launch: launch === null ? null : launchOf(launch, names, enforce),
    chat: chat === null ? null : chatPart(chat, names, enforce, () => capabilities().chat?.fork === true),
    conversations: conversations === null ? null : conversationsOf(agent.id, conversations, names),
    handover: handover === null ? null : { write: (sessionId, signal) => handover.write(names.nativeOf(sessionId), signal) },
    seesProcesses: processes !== null,
    runningIn: async (table) => {
      const running = await processes?.scan(table) ?? null
      if (running === null) return null
      const sessions = running.flatMap(({ nativeId, pid, own, where, status }): RunningSession[] => {
        const sessionId = nativeId === null ? null : names.known(nativeId)
        if (sessionId === null) return []
        return [{ sessionId, pid, own, where: table.isInShellTab(pid) ? 'a shell tab in Apiary' : where ?? 'another program', status: status ?? null }]
      })
      return { sessions, unnamed: running.some((r) => !r.own && r.nativeId === null) }
    },
  }
}
