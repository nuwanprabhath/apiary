/** How a Codex terminal is started, and which conversation it is on. */
import type { ChatPermissionMode } from '@shared/domain/chat'
import { PROVIDERS } from '@shared/providers'
import type { AgentLaunch, AgentTerminalRequest } from '../agent'
import type { ChatOptions, TerminalLaunch } from '../types'
import { agentProgram } from '../program/agentProgram'
import { noSuchMode } from '../program/words'
import { isCodexMode, policyOf, type CodexMode } from './settings'

export interface CodexLaunchDeps {
  binary: () => string | null
  /** False under `APIARY_NO_PATH_PROVIDERS`. */
  searchPath: boolean
  /** A conversation begun in a chat with nothing said in it, which Codex has not kept. */
  isUnsaid: (nativeId: string) => boolean
}

const { label } = PROVIDERS.codex.text

/** The command line has no policy that asks before every change. With nothing writable, each change has to ask. */
const SANDBOX_OF: Record<CodexMode, string> = { manual: 'read-only', acceptEdits: 'workspace-write', auto: 'workspace-write' }

/** A value of its configuration, which is read as TOML: a quoted text is the same there. */
const configured = (key: string, value: string): string[] => ['-c', `${key}=${JSON.stringify(value)}`]

/** Said on every start: what is left out falls back to Codex's own choice, which may be to review its own requests. */
function modeFlags(mode: ChatPermissionMode): string[] {
  if (!isCodexMode(mode)) throw new Error(noSuchMode('codex'))
  return ['-s', SANDBOX_OF[mode], '-a', 'on-request', ...configured('approvals_reviewer', policyOf(mode).approvalsReviewer)]
}

const optionFlags = ({ permissionMode = 'manual', model, effort }: ChatOptions): string[] => [
  ...modeFlags(permissionMode), ...(model === undefined ? [] : ['-m', model]), ...(effort === undefined ? [] : configured('model_reasoning_effort', effort)),
]

function conversationArgs({ intent }: AgentTerminalRequest, isUnsaid: CodexLaunchDeps['isUnsaid']): string[] {
  if (intent.kind === 'fork') throw new Error(`${label}'s terminal cannot fork a conversation from here`)
  if (intent.kind === 'new') return []
  if (isUnsaid(intent.nativeId)) throw new Error(`Nothing has been said in this conversation, so ${label} has not kept it. Send a message in its chat first, or start a new terminal.`)
  return ['resume', intent.nativeId]
}

export function createCodexLaunch({ binary, searchPath, isUnsaid }: CodexLaunchDeps): AgentLaunch {
  return {
    terminal: (request): TerminalLaunch => ({
      // Its shared server keeps the settings of whoever started it, and holds a conversation after the terminal has gone.
      command: { bin: agentProgram('codex', binary(), searchPath), flags: [...conversationArgs(request, isUnsaid), '--no-daemon', ...optionFlags(request.options ?? {})] },
      env: {},
    }),
    takes: ['permissionMode', 'model', 'effort'],
    // A new terminal's conversation is found by `ConversationSync`: Codex picks its id and does not say it.
    sessionOf: ({ openedOn }) => (openedOn === null ? null : { nativeId: openedOn, name: null, nameIsUser: false, status: null }),
  }
}
