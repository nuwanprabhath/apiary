/** Opening a conversation: a new one, or one the agent already has, replayed into the journal, or gone on with as it is. */
import type { NormalizedChatEvent } from '@shared/domain/chatEvents'
import type { SessionId } from '@shared/domain/ids'
import { isRecord } from '@shared/guards'
import { conversationGoneText, PROVIDERS } from '@shared/providers'
import type { AcpClient } from './acpClient'
import { Replay, type AcpChatDeps } from './acpConversations'
import { messagesInJournal, type JournalWriter } from '../journal/journalWriter'
import { AcpError } from './acpTypes'
import { ChatStopError } from '../program/chatStop'
import type { AcpDialect } from './dialect'
import { hasRunHere, loadNote } from '../journal/loadNote'

export interface Opening {
  dialect: AcpDialect
  deps: AcpChatDeps
  client: AcpClient
  cwd: string
  sessionId: SessionId
  nativeId: string
  writer: JournalWriter
  /** Throws once the start has been given up. */
  stillWanted: () => void
  said: (event: NormalizedChatEvent) => void
  /** Who hears the updates meanwhile; null when the replay is over. */
  hearing: (replay: Replay | null) => void
}

const saysGone = (dialect: AcpDialect, error: unknown): boolean => error instanceof AcpError && dialect.isConversationGone(error)

/** `note`: for the person, before the first message. */
interface MadeConversation { nativeId: string; config: NormalizedChatEvent[]; note: string | null }

/** A new conversation, under the id the agent gives it. */
export async function makeConversation(dialect: AcpDialect, client: AcpClient, cwd: string): Promise<MadeConversation> {
  return madeIn(dialect, await client.request('session/new', { cwd, mcpServers: [] }))
}

function madeIn(dialect: AcpDialect, made: unknown): MadeConversation {
  if (!isRecord(made) || typeof made.sessionId !== 'string') throw new Error(`${PROVIDERS[dialect.id].text.label} made no conversation`)
  return { nativeId: made.sessionId, config: dialect.configEvents(made.configOptions), note: dialect.newChatNote(made.configOptions) }
}

/** The agent's copy of its conversation `from`, under an id of its own. */
export async function forkConversation(dialect: AcpDialect, client: AcpClient, cwd: string, from: string): Promise<MadeConversation> {
  const asked = client.request('session/fork', { sessionId: from, cwd, mcpServers: [] })
  return madeIn(dialect, await asked.catch((e: unknown) => {
    throw saysGone(dialect, e) ? new Error(conversationGoneText(dialect.id), { cause: e }) : e
  }))
}

function sayConfig({ dialect, said }: Opening, answer: unknown): void {
  if (isRecord(answer)) for (const event of dialect.configEvents(answer.configOptions)) said(event)
}

/** Loads the conversation and brings its text into the journal. `forgotten`: the agent has none, and nothing was said in it. */
export async function loadConversation(at: Opening): Promise<{ note: string | null } | 'forgotten'> {
  const { dialect, deps, client, cwd, sessionId, nativeId, stillWanted } = at
  const ranHere = hasRunHere(deps.engine, sessionId)
  await deps.journal.create({ sessionId, cwd, title: null, startedAtMs: deps.now() })
  await at.writer.written
  const known = await messagesInJournal(deps.source.transcriptPathFor(cwd, sessionId))
  stillWanted()
  const replay = new Replay(dialect, () => nativeId)
  at.hearing(replay)
  try {
    const loaded = await client.request('session/load', { sessionId: nativeId, cwd, mcpServers: [] }, { timeoutMs: dialect.limits.replayMs })
    stillWanted()
    sayConfig(at, loaded)
  } catch (e) {
    if (!saysGone(dialect, e)) throw e
    if (known.length > 0) throw new ChatStopError('conversation-gone', conversationGoneText(dialect.id), { cause: e })
    return 'forgotten'
  } finally {
    at.hearing(null)
  }
  const outcome = await deps.journal.reconcile(sessionId, replay.messages(), deps.now())
  deps.engine.update(sessionId, { needsLoad: false })
  return { note: loadNote(dialect.id, outcome, known.length > 0, ranHere) }
}

/** Goes on in a new process where the last one stopped, with nothing replayed. False: the agent cannot. */
export async function resumeConversation(at: Opening): Promise<boolean> {
  const { dialect, client, nativeId, cwd } = at
  try {
    sayConfig(at, await client.request('session/resume', { sessionId: nativeId, cwd, mcpServers: [] }))
    return true
  } catch (e) {
    if (saysGone(dialect, e)) return false
    throw e
  }
}
