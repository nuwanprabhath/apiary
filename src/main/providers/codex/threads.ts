/** Codex's conversations and turns: what is asked about them, and what the answers say. */
import type { TranscriptMessage } from '@shared/domain/transcript'
import { isFiniteNumber, isRecord } from '@shared/guards'
import { log } from '../../log/logger'
import type { AgentConversation } from '../agent'
import type { CodexClient } from './client'
import { codexRecords, codexText } from './fields'
import { finishedItem, itemBase } from './items'
import { CodexError } from './rpc'
import { policyOf, readModel, type CodexMode, type CodexModel } from './settings'

export interface ThreadSettings { cwd: string; mode: CodexMode; model: string | null }

/** Said on every start and every resume: what is left out falls back to Codex's own choice. */
const settingsParams = ({ cwd, mode, model }: ThreadSettings): Record<string, unknown> =>
  ({ cwd, ...(model !== null && { model }), ...policyOf(mode), sandbox: 'workspace-write' })

/** Only on disk, to be resumed or listed, from its first turn on. */
export const openThread = (client: CodexClient, settings: ThreadSettings): Promise<unknown> => client.request('thread/start', settingsParams(settings))
/** `excludeTurns`: the conversation is read a page at a time (`readConversation`). */
export const resumeThread = (client: CodexClient, threadId: string, settings: ThreadSettings): Promise<unknown> =>
  client.request('thread/resume', { threadId, excludeTurns: true, ...settingsParams(settings) })

/** The thread an answer is about. */
export function threadIdOf(answer: unknown): string {
  const thread = isRecord(answer) && isRecord(answer.thread) ? answer.thread : {}
  if (typeof thread.id !== 'string') throw new Error('Codex gave the conversation no id Apiary can use')
  return thread.id
}

export interface TurnSettings { mode: CodexMode; model: string | null; effort: string | null }

const textInput = (text: string): unknown[] => [{ type: 'text', text }]

/** Never while a turn runs: Codex would take it as a steer. What is set here stays for later turns. */
export const turnParams = (threadId: string, text: string, { mode, model, effort }: TurnSettings): Record<string, unknown> =>
  ({ threadId, input: textInput(text), ...(model !== null && { model }), ...(effort !== null && { effort }), ...policyOf(mode) })
/** Text for the turn under way. When it is refused the turn is over or another one: the text waits for the next. */
export const steerParams = (threadId: string, turnId: string, text: string): Record<string, unknown> =>
  ({ threadId, input: textInput(text), expectedTurnId: turnId })

/** The turn a `turn/start` began; null when the answer does not say. */
export const turnIdOf = (answer: unknown): string | null =>
  (isRecord(answer) && isRecord(answer.turn) ? codexText(answer.turn.id) || null : null)

/** Told by their words: Codex gives them no code or data of their own. */
const says = (error: unknown, words: RegExp): boolean => error instanceof CodexError && words.test(error.message)
export const isThreadGone = (error: unknown): boolean => says(error, /no rollout found for thread id/i)
export const isThreadHeldElsewhere = (error: unknown): boolean => says(error, /already has an active writer/i)
/** Stop came after the end: nothing is wrong. */
export const isNothingToStop = (error: unknown): boolean => says(error, /no active turn to interrupt/i)

/** A list paged without end stops here. */
const PAGE_LIMIT = 200

/** Every row of a paged answer. Throws when a page is not one: half a list would look like all of it. */
async function everyRow(client: CodexClient, method: string, params: Record<string, unknown>): Promise<Record<string, unknown>[]> {
  const rows: Record<string, unknown>[] = []
  let cursor: string | null = null
  for (let page = 0; page < PAGE_LIMIT; page++) {
    const answer = await client.request(method, cursor === null ? params : { ...params, cursor })
    if (!isRecord(answer) || !Array.isArray(answer.data)) throw new Error(`Codex answered ${method} in a way Apiary cannot read`)
    rows.push(...codexRecords(answer.data))
    const next = codexText(answer.nextCursor)
    if (next === '' || next === cursor) return rows
    cursor = next
  }
  throw new Error(`Codex did not come to the end of ${method}`)
}

function listedThread(thread: Record<string, unknown>): AgentConversation[] {
  if (typeof thread.id !== 'string' || typeof thread.cwd !== 'string' || thread.ephemeral === true) return []
  return [{
    nativeId: thread.id, cwd: thread.cwd, title: codexText(thread.name) || codexText(thread.preview) || null,
    // It gives whole seconds. The end of that second, so that one begun by a terminal is never older than the terminal.
    updatedAtMs: isFiniteNumber(thread.updatedAt) ? thread.updatedAt * 1000 + 999 : 0,
  }]
}

/** `modelProviders: []` is every service's: left out, only the one in use now is listed. */
export async function listConversations(client: CodexClient): Promise<AgentConversation[]> {
  const rows = await everyRow(client, 'thread/list', { limit: 100, sortKey: 'updated_at', modelProviders: [] })
  const found = rows.flatMap(listedThread)
  if (found.length < rows.length) log.info('auto-import', 'left out conversations Codex lists', { count: rows.length - found.length })
  return found
}

/** Codex says when a turn began and ended, and nothing of what is between. */
function turnMessages(turn: Record<string, unknown>): TranscriptMessage[] {
  const turnId = codexText(turn.id)
  const at = (seconds: unknown): number | null => (isFiniteNumber(seconds) ? seconds * 1000 : null)
  const items = codexRecords(turn.items).filter((item) => codexText(item.id) !== '')
  const answer = items.map((item) => item.type).lastIndexOf('agentMessage')
  const asked = items.findIndex((item) => item.type === 'userMessage')
  return items.flatMap((item, i) =>
    finishedItem(item, itemBase(turnId, codexText(item.id)), i === asked ? at(turn.startedAt) : i === answer ? at(turn.completedAt) : null))
}

/** The whole conversation, oldest first, from the paged history: `thread/read` no longer has it. */
export async function readConversation(client: CodexClient, threadId: string): Promise<TranscriptMessage[]> {
  const turns = await everyRow(client, 'thread/turns/list', { threadId, limit: 50, sortDirection: 'asc', itemsView: 'full' })
  return turns.flatMap(turnMessages)
}

export async function listModels(client: CodexClient): Promise<CodexModel[]> {
  return (await everyRow(client, 'model/list', { limit: 100, includeHidden: false })).flatMap(readModel)
}
