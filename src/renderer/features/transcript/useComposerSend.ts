import { askAside, asideQuestion, openAside } from '../../state/chatAside'
import { isMcpCommand, openMcp } from '../../state/chatMcp'
import { ptyIdOfSession, type PtyId } from '@shared/domain/ids'
import { use, useCallback } from 'react'
import { useCapabilities } from '../../state/providersStore'
import { AgentContext } from '../../ui/message/MessageRow'
import type { ChatState } from '@shared/domain/chat'
import { agentText } from '@shared/providers'
import type { NewSessionInfo, SessionNode } from '@shared/types'
import { isLoginCommand, startSessionLogin } from '../../state/accountsStore'
import { useNotifications } from '../../ui/notifications'
import { sendChat, startChat, terminalBusy } from '../../state/chatStore'
import { isSending, useSending, whileSending } from '../../state/sendingStore'
import { findResumeConflict } from '../../state/sessions'
import { currentActiveTabs } from '../../state/activeTabsStore'
import { sendPrompt } from '../../state/terminals'
import { queueInTerminal } from '../../state/terminalQueue'
import type { Attachment } from './composerAttachments'
import type { ChatChoices } from './useChatChoices'

interface SendDeps {
  session: SessionNode
  ptyId: PtyId | null
  running: boolean
  onResume: () => Promise<void>
  onShowSession: () => void
  chatMode: boolean
  chat: ChatState | null
  chatRunning: boolean
  choices: ChatChoices
  text: string
  attachments: Attachment[]
  /** The message went: empty the box and the attachments. */
  onSent: () => void
  /** Opens the terminal `/login` starts as a tab; without it, `/login` goes to Claude as any message. */
  onSessionStarted?: (info: NewSessionInfo) => void
}

const terminalKeepsIt = (agent: string): string => `${agent} is working in this session’s terminal, so the servers are the terminal’s until it finishes. Type /mcp in the terminal, or open this again once ${agent} is idle.`

/** How a chat starts from the message box: taking over an idle terminal, with what the box has picked. */
/** A model left at its default keeps what the terminal ran on, or the take-over would quietly switch it. */
function startOptions({ startModel, startMode, startEffort, terminalModel }: ChatChoices): Parameters<typeof startChat>[1] {
  const model = startModel !== 'default' ? startModel : terminalModel?.model ?? null
  const effort = startEffort ?? (startModel === 'default' ? terminalModel?.effort ?? null : null)
  return {
    takeOver: true,
    ...(model !== null ? { model } : {}),
    ...(startMode !== '' ? { permissionMode: startMode } : {}),
    ...(effort !== null ? { effort } : {}),
  }
}

/** Types into the session's terminal, unless a question is open there: Enter would answer it. */
async function typeIntoTerminal(session: SessionNode, ptyId: PtyId, text: string, agent: string): Promise<void> {
  const tabs = await currentActiveTabs()
  if (tabs.some((t) => (t.key === session.sessionId || t.key === ptyId) && t.status === 'waiting')) {
    throw new Error(`${agent} is waiting for an answer in the terminal. Answer it there, then send this again.`)
  }
  await sendPrompt(ptyId, text)
}

/** Sends what is in the message box, or just `command` (from the "/" menu, the playbooks chip, a
 *  "Following" row), leaving the box as it is. */
export function useComposerSend(d: SendDeps): { sending: boolean, send: (command?: string) => Promise<void> } {
  const { notifyError } = useNotifications()
  const { session, ptyId, running, onResume, onShowSession, chatMode, chat, chatRunning, choices, text, attachments, onSent, onSessionStarted } = d
  const sending = useSending(session.sessionId)
  const { provider } = use(AgentContext)
  const { chat: answers, sessions: { changeSurface } } = useCapabilities(provider)
  const agent = agentText(provider).label

  const deliver = useCallback(async (command?: string): Promise<void> => {
    const body = command ?? text.trim()
    const images = command === undefined ? attachments : []
    try {
      // Claude reads an image from its path, so that is what the message carries, one per line under the prose.
      const lines = [body, ...images.map((a) => a.path)].filter((l) => l !== '')
      if (chatMode) {
        // `/btw <question>`: a side question, answered apart from the conversation. Nothing is sent
        // to the chat, so it can be asked mid-turn and starts or takes over nothing. (A terminal
        // has Claude Code's own `/btw`; there the message goes to it, below.)
        // `/btw` alone opens the thread as it was left, to carry on with it.
        const aside = asideQuestion(body)
        // `/btw`, `/login` and `/mcp` are Apiary's own only where the agent can do them; else they are its own commands.
        if (aside !== null && answers?.aside === true) {
          const asideSession = chat?.sessionId ?? session.sessionId
          if (aside === '') openAside(asideSession)
          else askAside(asideSession, aside)
          if (command === undefined) onSent()
          return
        }
        // `/login`: Claude Code's own is not available in stream-json mode ("isn't available in this
        // environment"), so it opens a terminal under the session's account that runs it there. The
        // sign-in link in it opens in this machine's browser, a remote window's too.
        if (answers?.login === true && isLoginCommand(body) && onSessionStarted !== undefined) {
          const info = await startSessionLogin(chat?.sessionId ?? session.sessionId)
          onSessionStarted(info)
          if (command === undefined) onSent()
          return
        }
        // `/mcp`: the card that reads and drives the chat's MCP servers, as the terminal's `/mcp`
        // dialog does. It needs a chat to ask, which it starts as a message would.
        if (answers?.mcpCard === true && isMcpCommand(body)) {
          const mcpSession = chat?.sessionId ?? session.sessionId
          void openMcp(mcpSession, async () => {
            if (chatRunning) return null
            if (running && ptyId !== null) {
              const terminal = await terminalBusy(session.sessionId)
              if (terminal.busy || terminal.backgroundTasks > 0 || !changeSurface) return terminalKeepsIt(agent)
            }
            await startChat(mcpSession, startOptions(choices))
            return null
          })
          if (command === undefined) onSent()
          return
        }
        // The chat takes the session over from its terminal if one is running: a session runs in
        // one place at a time (main stops the terminal's claude first), on the same file.
        //
        // Not when the terminal is mid-turn or has background tasks running (they die with it):
        // it keeps the session and the message is typed into it. Claude Code queues a message
        // typed while it works, as the chat does. So does one whose agent cannot follow it into a chat.
        const sessionId = chat?.sessionId ?? session.sessionId
        if (!chatRunning && running && ptyId !== null) {
          const terminal = await terminalBusy(session.sessionId)
          if (terminal.busy || terminal.backgroundTasks > 0 || !changeSurface) {
            // Claude can take it in while it is still being delivered.
            const sentAt = Date.now()
            await typeIntoTerminal(session, ptyId, lines.join('\n'), agent)
            queueInTerminal(session.sessionId, lines.join('\n'), sentAt)
            if (command === undefined) onSent()
            return
          }
        }
        if (!chatRunning) {
          try {
            await startChat(sessionId, startOptions(choices))
          } catch (e) {
            // Open in a program Apiary does not own: resuming asks how to open it, and throws until that is chosen.
            if (await findResumeConflict(session.sessionId) !== null) await onResume()
            throw e
          }
        }
        await sendChat(sessionId, lines.join('\n'))
        if (command === undefined) onSent()
        return
      }
      let target: PtyId | null = ptyId
      if (!running || target === null) {
        // Resuming is what makes there be anything to type into.
        await onResume()
        target = ptyIdOfSession(session.sessionId)
      }
      await typeIntoTerminal(session, target, lines.join('\n'), agent)
      if (command === undefined) onSent()
      onShowSession()
    } catch (e) {
      notifyError(e, 'Could not send that message')
    }
  }, [text, attachments, ptyId, running, onResume, onShowSession, session, agent, notifyError, chatMode, chatRunning, chat?.sessionId, choices, onSent, onSessionStarted, answers, changeSurface])

  const nothingTyped = text.trim() === '' && attachments.length === 0
  const send = useCallback(async (command?: string): Promise<void> => {
    if (command === undefined ? nothingTyped || isSending(session.sessionId) : command === '') return
    await whileSending(session.sessionId, () => deliver(command))
  }, [deliver, nothingTyped, session.sessionId])

  return { sending, send }
}
