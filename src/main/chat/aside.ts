import { isClaudeModel, type AsideTurn } from '@shared/domain/chat'
import type { SessionId } from '@shared/domain/ids'
import type { LaunchAccounts } from '../accounts/accountService'
import { extractText, type ClaudeOneShot } from '../claude/claudeOneShot'
import type { ChatManager } from './chatManager'

const MAX_ASIDE_CHARS = 4000
const ASIDE_TIMEOUT_MS = 3 * 60_000

/** How much of a side thread goes back with a follow-up: its newest exchanges, each answer capped. */
const ASIDE_EARLIER_TURNS = 6
const ASIDE_EARLIER_ANSWER_CHARS = 4000

/**
 * The side question as asked: about the conversation above, which goes on without it. A follow-up
 * carries the thread's earlier exchanges, which are not in the session (nothing of a side question is
 * saved), so "and the other one?" can be answered.
 */
function asidePrompt(question: string, earlier: readonly AsideTurn[]): string {
  const thread = earlier.slice(-ASIDE_EARLIER_TURNS).map((t) => `Side question: ${t.question}\nYour answer: ${t.answer.slice(0, ASIDE_EARLIER_ANSWER_CHARS)}`)
  return 'This is a side question (/btw) about the conversation above, asked while it carries on. '
    + 'Answer it briefly from what is above. You have no tools here; do not continue, repeat or redo the main task.\n\n'
    + (thread.length > 0 ? `Earlier in this side thread:\n\n${thread.join('\n\n')}\n\n` : '')
    + `Side question: ${question}`
}

/**
 * A side question (`/btw`): answered from the session's conversation so far, by a `claude` of its
 * own that resumes the session as a fork and writes nothing back, with no tools. The session,
 * its file and a chat running in it are untouched, so it can be asked mid-turn. Claude Code's own
 * `/btw` is not available in stream-json mode ("isn't available in this environment", 2.1.302).
 */
export async function answerAside(
  deps: { chats: ChatManager; accounts: LaunchAccounts; aside: () => ClaudeOneShot }, sessionId: SessionId, question: string, earlier: readonly AsideTurn[],
): Promise<string> {
  const text = question.trim()
  if (text === '') throw new Error('Write a question after /btw.')
  if (text.length > MAX_ASIDE_CHARS) throw new Error(`A side question is at most ${String(MAX_ASIDE_CHARS)} characters.`)
  // Left out when it cannot be put on a command line: the fork then runs on the session's own.
  const model = deps.chats.state(sessionId)?.model
  const stdout = await deps.aside().run({
    prompt: asidePrompt(text, earlier),
    model: isClaudeModel(model) ? model : undefined,
    resume: sessionId,
    env: deps.accounts.launchEnv(deps.accounts.accountOf(sessionId)),
    timeoutMs: ASIDE_TIMEOUT_MS,
    maxStdout: 256 * 1024,
    what: 'an answer',
    tag: 'btw',
  })
  const answer = extractText(stdout)
  if (answer === null) throw new Error('Claude did not answer the side question.')
  return answer
}
