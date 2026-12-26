/**
 * Claude's note for another agent to carry a session on: asked the `/btw` way (`aside.ts`), of a
 * copy of the conversation with no tools, so the session and its file stay as they were.
 */
import { asSessionId, type SessionId } from '@shared/domain/ids'
import type { HandoverFailure } from '@shared/domain/provider'
import { errorMessage } from '@shared/errors'
import { isRecord } from '@shared/guards'
import type { LaunchAccounts } from '../accounts/accountService'
import { extractText, OneShotError, type ClaudeOneShot } from '../claude/claudeOneShot'
import { log } from '../log/logger'
import type { AgentHandover } from '../providers/agent'
import { HandoverError } from '../providers/types'

export const HANDOVER_TIMEOUT_MS = 60_000

const HANDOVER_PROMPT = 'Another coding agent is about to carry this work on, and it cannot see the conversation above. '
  + 'Write it a short handover note from what is above, under these headings: Goal, Decisions, Files changed, What is left, Open questions. '
  + 'Say only what the conversation shows. You have no tools here; do not continue or redo the work.'

export interface ClaudeHandoverDeps {
  accounts: Pick<LaunchAccounts, 'launchEnv' | 'accountOf'>
  /** A fresh one-shot `claude` for each note, so two can be written at once. */
  oneShot: () => Pick<ClaudeOneShot, 'run' | 'cancel'>
}

const REASONS: [HandoverFailure, RegExp][] = [
  ['limit', /hit your [\w -]*limit|usage limit|rate.?limit/i],
  ['signed-out', /\/login|not logged in|authenticat|invalid api key|oauth/i],
  ['offline', /ENOTFOUND|ECONNREFUSED|ETIMEDOUT|EAI_AGAIN|connection error|fetch failed|network/i],
]

/** What claude said went wrong: its own words in the JSON it prints, else what it wrote on stderr. */
function said(stdout: string): string {
  try {
    const envelope = JSON.parse(stdout.trim()) as unknown
    return isRecord(envelope) && typeof envelope.result === 'string' ? envelope.result : ''
  } catch {
    return ''
  }
}

const reasonFor = (text: string): HandoverFailure => REASONS.find(([, pattern]) => pattern.test(text))?.[0] ?? 'failed'

function failureOf(e: unknown): HandoverFailure {
  if (!(e instanceof OneShotError)) return reasonFor(errorMessage(e))
  if (e.reason !== 'exit') return e.reason
  return reasonFor(`${said(e.stdout)}\n${e.message}`)
}

async function write(deps: ClaudeHandoverDeps, sessionId: SessionId, signal: AbortSignal): Promise<string> {
  if (signal.aborted) throw new HandoverError('cancelled')
  const run = deps.oneShot()
  const cancel = (): void => { run.cancel() }
  signal.addEventListener('abort', cancel, { once: true })
  try {
    const stdout = await run.run({
      prompt: HANDOVER_PROMPT, resume: sessionId, env: deps.accounts.launchEnv(deps.accounts.accountOf(sessionId)),
      timeoutMs: HANDOVER_TIMEOUT_MS, maxStdout: 256 * 1024, what: 'a handover note', tag: 'handover',
    })
    const note = extractText(stdout)
    if (note === null) throw new HandoverError(reasonFor(said(stdout)))
    return note
  } catch (e) {
    const failure = e instanceof HandoverError ? e : new HandoverError(signal.aborted ? 'cancelled' : failureOf(e))
    log.info('chat', 'no handover note', { sessionId, reason: failure.reason })
    throw failure
  } finally {
    signal.removeEventListener('abort', cancel)
  }
}

export function createClaudeHandover(deps: ClaudeHandoverDeps): AgentHandover {
  // Claude's own id is the session's.
  return { write: (nativeId, signal) => write(deps, asSessionId(nativeId), signal) }
}
