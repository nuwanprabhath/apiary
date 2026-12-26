/** Brings what was said in a conversation into Apiary's copy of it, when a chat opens it. */
import type { SessionId } from '@shared/domain/ids'
import { errorMessage } from '@shared/errors'
import { PROVIDERS } from '@shared/providers'
import { log } from '../../log/logger'
import { loadNote } from '../journal/loadNote'
import type { EngineStates, SessionJournal } from '../journal/types'
import type { CodexClient } from './client'
import { readConversation } from './threads'

export interface HistoryDeps {
  journal: SessionJournal
  engine: EngineStates
  now: () => number
}

export interface Reading {
  sessionId: SessionId
  threadId: string
  /** Apiary had text of it before. */
  hadText: boolean
  /** Apiary has run it before. */
  ranHere: boolean
}

/** The line the chat says about it, if any. `stillWanted` throws once the chat has been stopped. */
export async function bringIn(client: CodexClient, deps: HistoryDeps, { sessionId, threadId, hadText, ranHere }: Reading, stillWanted: () => void): Promise<string | null> {
  const { label } = PROVIDERS.codex.text
  const replay = await readConversation(client, threadId).catch((e: unknown) => {
    log.warn('chat', 'could not read a conversation of Codex', { sessionId, error: errorMessage(e) })
    return null
  })
  stillWanted()
  // The chat can go on: Codex has the conversation, and only its text here is behind.
  if (replay === null) return `${label} did not give the text of this conversation, so some of it may be missing here. ${label} itself still has it.`
  const outcome = await deps.journal.reconcile(sessionId, replay, deps.now())
  deps.engine.update(sessionId, { needsLoad: false })
  return loadNote('codex', outcome, hadText, ranHere)
}
