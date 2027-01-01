import { chatActivity, withBackgroundTasks, type ActivityStatus } from '@shared/activity'
import { startedSince } from '@shared/backgroundTasks'
import { asSessionId, type PtyId, type SessionId, type SessionProvider } from '@shared/domain/ids'
import type { ScreenProfile } from '@shared/screenProfiles'
import type { ActiveTabPayload, OpenTab } from '@shared/domain/tabs'
import { screenProfile } from '@shared/providers'
import type { ChatService } from '../chat/chatService'
import { fireAndForget } from '../log/fireAndForget'
import { log } from '../log/logger'
import type { ConversationSync } from '../providers/conversationSync'
import type { PtyManager } from '../pty/ptyManager'
import type { TranscriptService } from '../sessions/transcriptService'
import type { TabRegistry } from '../windows/tabRegistry'

export interface ActiveTabsDeps {
  tabs: Pick<TabRegistry, 'list'>
  pty: Pick<PtyManager, 'has' | 'screen' | 'lastOutputAt' | 'startedAt'> & Partial<Pick<PtyManager, 'providerOf'>>
  chats: Pick<ChatService, 'state'>
  transcripts: Pick<TranscriptService, 'backgroundTaskList'>
  /** A stored session's provider; Claude for every tab when left out. */
  providerOfSession?: (sessionId: SessionId) => SessionProvider | null
  /** Finds a new terminal's conversation and reads what was said; nothing to find when left out. */
  conversations?: Pick<ConversationSync, 'terminalWorking' | 'terminalTurnOver' | 'terminalSession'>
  now: () => number
}

/**
 * What each open tab is doing, for the Active section. A terminal's activity is read from its
 * rendered screen, by its provider's screen profile, and a chat's from its state; background tasks
 * go on with nothing on the screen, so an idle terminal asks its session file and an idle chat
 * already knows.
 */
export class ActiveTabsService {
  /** Each terminal tab's last status, so the log says once why it turned running or waiting, and a
   *  turn's end is seen. Invalidated by `list`: a tab no longer listed is dropped. */
  private readonly lastStatus = new Map<string, ActivityStatus>()

  constructor(private readonly deps: ActiveTabsDeps) {}

  async list(): Promise<ActiveTabPayload[]> {
    const tabs = this.deps.tabs.list()
    const listed = new Set(tabs.map((tab) => tab.key))
    for (const key of this.lastStatus.keys()) if (!listed.has(key)) this.lastStatus.delete(key)
    return Promise.all(tabs.map(async (tab) => {
      const provider = this.providerOf(tab)
      const profile = screenProfile(provider)
      const screen = tab.ptyId === null ? null : this.deps.pty.screen(tab.ptyId)
      const notice = screen === null ? null : profile.notice(screen)
      const question = screen === null ? null : profile.question(screen)
      return {
        windowNumber: tab.windowNumber,
        key: tab.key,
        view: tab.view,
        label: tab.label,
        provider,
        status: await this.statusOf(tab, profile),
        ...(notice === null ? {} : { notice }),
        ...(question === null ? {} : { question }),
      }
    }))
  }

  /** The session's provider; a new terminal whose session is not known yet has the one its pty runs. */
  private providerOf({ key, ptyId }: OpenTab): SessionProvider {
    const running = ptyId === null ? null : this.deps.pty.providerOf?.(ptyId) ?? null
    if (running !== null) return running
    const matched = ptyId === null ? null : this.deps.conversations?.terminalSession(ptyId) ?? null
    return this.deps.providerOfSession?.(matched ?? asSessionId(key)) ?? 'claude'
  }

  private async statusOf(tab: OpenTab, profile: ScreenProfile): Promise<ActivityStatus> {
    const { pty, chats, transcripts, now } = this.deps
    if (tab.ptyId === null) return chatActivity(chats.state(asSessionId(tab.key)))
    const alive = pty.has(tab.ptyId)
    const at = now()
    const lastOutputAt = pty.lastOutputAt(tab.ptyId)
    const why = profile.explain(pty.screen(tab.ptyId), lastOutputAt, at, alive)
    const tasks = why.status === 'idle' ? startedSince(await transcripts.backgroundTaskList(tab.key), pty.startedAt(tab.ptyId)) : []
    const status = withBackgroundTasks(why.status, tasks)
    const before = this.lastStatus.get(tab.key)
    if (status !== 'idle' && status !== 'stopped' && before !== status) {
      // Which rule said so, never what the screen says: the log carries no conversation.
      log.info('activity', `terminal tab is ${status}`, {
        ptyId: tab.ptyId, rule: tasks.length > 0 ? 'background-tasks' : why.rule, line: why.line, tasks: tasks.length, msSinceOutput: at - lastOutputAt,
      })
    }
    this.lastStatus.set(tab.key, status)
    this.lookForConversation(tab, tab.ptyId, before, status)
    return status
  }

  /** During a turn, after it and when the terminal ends, a new terminal may have a conversation to be matched to; after it a chat view has text to catch up on. */
  private lookForConversation(tab: OpenTab, ptyId: PtyId, before: ActivityStatus | undefined, status: ActivityStatus): void {
    const working = status === 'running' || status === 'waiting'
    const turnOver = (before === 'running' || before === 'waiting') && !working
    const ended = status === 'stopped' && before !== undefined && before !== 'stopped'
    const { conversations } = this.deps
    if (conversations === undefined) return
    if (working) fireAndForget(conversations.terminalWorking(ptyId), 'auto-import')
    if (turnOver || ended) fireAndForget(conversations.terminalTurnOver(ptyId, asSessionId(tab.key), tab.view === 'transcript'), 'auto-import')
  }
}
