/** OpenCode in the words of the shared ACP engine: `opencode acp`, and what is OpenCode's own about it. */
import type { AcpDialect } from '../acp/dialect'
import { childSessionOf } from './child'
import { OPENCODE_ENV, openCodeLaunch } from './command'
import { OpenCodeUpdates } from './events'
import { optionEvents, ownModelsNote } from './options'
import { openCodePermission } from './permission'
import { openCodeReadiness, openCodeVersion, refusedVersionText } from './probe'
import { openCodeQuestion } from './questions'
import { AGENT_OF_MODE } from './rules'
import { isSessionGone, UNTITLED } from './sessions'
import type { OpenCodeStarts } from './start'
import { OPENCODE_SIGNED_OUT_TEXT, promptErrorEnd } from './turnEnd'

export function openCodeDialect(starts: OpenCodeStarts): AcpDialect {
  return {
    id: 'opencode',
    env: OPENCODE_ENV,
    launch: async ({ program, cwd, mode }) => openCodeLaunch({ program, ...await starts.rulesFor(mode, cwd) }, ['acp']),
    readinessOf: (version) => openCodeReadiness(openCodeVersion(version)),
    refusedVersionText,
    signIn: 'model',
    signedOutText: OPENCODE_SIGNED_OUT_TEXT,
    newChatNote: ownModelsNote,
    // It then says when it shortens a conversation.
    offers: { session: { compaction: {} } },
    isConversationGone: isSessionGone,
    isConversation: (listed) => childSessionOf(listed) === null,
    untitled: UNTITLED,
    modes: AGENT_OF_MODE,
    // The rules of a mode are in what the process was started with; its agent alone holds nobody back.
    modeChange: 'restart',
    midTurn: 'wait',
    effortOption: 'effort',
    configEvents: optionEvents,
    reader: (deps) => new OpenCodeUpdates(deps),
    permission: openCodePermission,
    question: openCodeQuestion,
    errorEnd: promptErrorEnd,
    // A start also asks the login shell, and each `opencode` starts a server of its own.
    limits: { startMs: 45_000, replayMs: 90_000, listMs: 30_000, quietMs: 20_000, stopMs: 5_000 },
  }
}
