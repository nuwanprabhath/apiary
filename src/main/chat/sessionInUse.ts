/** Whether a conversation is open or working: the one answer removing, erasing and the clean-up ask. */
import type { ChatState } from '@shared/domain/chat'
import type { SessionId } from '@shared/domain/ids'
import { agentText, PROVIDERS } from '@shared/providers'
import type { ConversationSync } from '../providers/conversationSync'
import type { ProviderRegistry } from '../providers/registry'
import type { Unlisted } from '../exec/processTable'
import { inPlace, NOT_CHECKED_REMEDY, notCheckedText, type RunningSessions } from '../providers/runningSessions'
import type { TerminalService } from '../terminals/terminalService'
import type { ChatManager } from './chatManager'

export interface SessionInUseDeps {
  chats: Pick<ChatManager, 'state'>
  terminals: Pick<TerminalService, 'holds'>
  providers: Pick<ProviderRegistry, 'ofSession'>
  conversations: Pick<ConversationSync, 'newTerminalOn'>
  running: Pick<RunningSessions, 'look'>
}

/** What `ChatService` knows of Apiary's own chats and terminals. */
export interface OwnSurfaces {
  holds: (sessionId: SessionId) => boolean
  isOpening: (sessionId: SessionId) => boolean
  opensTerminal: (sessionId: SessionId) => boolean
  terminalsOf: (sessionId: SessionId) => string[]
  /** Ends the chat; resolves once its process has gone. */
  stop: (sessionId: SessionId) => Promise<void>
}

/** A chat that is doing something, or has something waiting: ending it would lose that. */
const isWorking = (state: ChatState | null): boolean => state !== null && (
  state.status === 'starting' || state.status === 'busy' || state.permissions.length > 0 || state.elicitations.length > 0
  || state.queued.some((q) => q.left === undefined) || (state.backgroundTasks?.length ?? 0) > 0
)

const quitIn = (label: string): string => `Quit ${label} in that terminal, then try again.`

/** What has the conversation, in a sentence. `unknown`: only that nobody can tell, which the person may overrule. */
export interface InUse { why: string; unknown: Unlisted | null }

const used = (why: string | null): InUse | null => (why === null ? null : { why, unknown: null })

/** The sentence where nobody is asked: it says what to do too. */
export const unaskedText = ({ why, unknown }: InUse): string => (unknown === null ? why : `${why} ${NOT_CHECKED_REMEDY[unknown]}`)

/**
 * Null when nothing has the conversation; the sentence names the agent and what to do. `endIdleChat`, for what the
 * person asked for, ends a chat that only waits. `anyway`: the person was told that Apiary cannot tell.
 */
export async function sessionInUse(
  own: OwnSurfaces, deps: SessionInUseDeps, sessionId: SessionId, { endIdleChat = false, anyway = false } = {},
): Promise<InUse | null> {
  const adapter = deps.providers.ofSession(sessionId)
  const { label } = agentText(adapter?.id ?? 'unknown')
  // First: it may find that a new terminal is on this conversation.
  const maybe = await deps.conversations.newTerminalOn(sessionId)
  let now = await deps.running.look()

  const beyondChat = (): InUse | null => {
    if (deps.terminals.holds(sessionId) || own.opensTerminal(sessionId) || own.terminalsOf(sessionId).length > 0) {
      return used(`This conversation is open in an Apiary terminal with ${label}. ${quitIn(label)}`)
    }
    if (maybe !== null) {
      const other = PROVIDERS[maybe].text.label
      return used(`This conversation may be open in the new ${other} terminal in this folder. ${quitIn(other)}`)
    }
    const [outside] = now.elsewhere(sessionId)
    return outside === undefined ? null : used(`${label} is still running this conversation ${inPlace(outside.where)}. Close it there, then try again.`)
  }
  const inWorkingChat = (): InUse | null => (own.isOpening(sessionId) || (own.holds(sessionId) && isWorking(deps.chats.state(sessionId)))
    ? used(`${label} is still working on this conversation. Stop it or wait for it to finish, then try again.`) : null)
  const notKnown = (): InUse | null => {
    // An agent whose processes never say is not asked about: the person could learn no more.
    if (anyway || adapter?.seesProcesses !== true) return null
    const unknown = now.whyUnknown(adapter.id)
    return unknown === null ? null : { why: notCheckedText(label, unknown), unknown }
  }
  const held = (): InUse | null => beyondChat() ?? inWorkingChat() ?? notKnown()

  // Not ended for a conversation that is refused or asked about anyway.
  if (endIdleChat && held() === null && own.holds(sessionId)) {
    await own.stop(sessionId)
    now = await deps.running.look()
  }
  // Apiary's own are asked with no wait after, so one opened during the looks above is seen.
  return held()
    ?? used(own.holds(sessionId) ? `This conversation is open in an Apiary chat with ${label}.` : null)
    ?? used(now.isRunning(sessionId) ? `${label} is still running this conversation. Close it, then try again.` : null)
}
