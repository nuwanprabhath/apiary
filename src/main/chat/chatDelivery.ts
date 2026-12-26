import { IPC } from '@shared/api'
import { chatActivity, type ActivityStatus } from '@shared/activity'
import { chatPush } from '@shared/chatPush'
import type { ChatLifecycle, ChatPush, ChatState } from '@shared/domain/chat'
import type { SessionId } from '@shared/domain/ids'
import type { WindowAttachments } from '../windows/windowAttachments'
import type { ChatManager } from './chatManager'

export interface ChatDeliveryDeps {
  chats: Pick<ChatManager, 'exitedStates' | 'forget'>
  attachments: WindowAttachments
  announce: (change: ChatLifecycle) => void
  activityChanged: () => void
}

/** Who hears a chat's states: the windows showing it, the rare `chatLifecycle` for all, and the pruning of exited chats. */
export class ChatDelivery {
  /** The last lifecycle announced (`status|previousSessionId`) and activity seen, per session, so a
   *  stream of identical states announces nothing. Kept after the chat is forgotten (`sweep`): a late
   *  state of that run must not announce its end a second time, and the next run's `running`
   *  replaces the entry. */
  private readonly announced = new Map<string, { lifecycle: string; activity: ActivityStatus }>()
  /**
   * The last state pushed per session, what the next push is diffed against (`chatPush`).
   * Invalidated by: the chat exiting, or `sweep` forgetting it.
   */
  private readonly pushed = new Map<string, ChatState>()
  /**
   * Per window, the sessions whose next push to it goes whole: it attached since the last one (a
   * new view, or a copy that fell behind and attached again). A delta would apply only onto a state
   * it may not hold, and refetching it loses to a stream faster than the round trip (a remote copy).
   */
  private readonly owedWhole = new Map<number, Set<string>>()

  constructor(private readonly deps: ChatDeliveryDeps) {}

  /** The state last pushed to windows of this session, or `current` when none was. */
  lastPushed(current: ChatState): ChatState {
    return this.pushed.get(current.sessionId) ?? current
  }

  attach(webContentsId: number, sessionId: SessionId): void {
    this.deps.attachments.attach(webContentsId, sessionId)
    const owed = this.owedWhole.get(webContentsId) ?? new Set<string>()
    owed.add(sessionId)
    this.owedWhole.set(webContentsId, owed)
  }

  detach(webContentsId: number, sessionId: SessionId): void {
    this.deps.attachments.detach(webContentsId, sessionId)
    this.owedWhole.get(webContentsId)?.delete(sessionId)
    this.sweep()
  }

  detachWindow(webContentsId: number): void {
    this.deps.attachments.detachWindow(webContentsId)
    this.owedWhole.delete(webContentsId)
    this.sweep()
  }

  push(state: ChatState): void {
    // Windows showing the session it is now on, and those still on the one `/clear` left: they
    // follow the chat until their tab does (`useChatTakeover`).
    const keys = this.keysOf(state)
    const push = chatPush(this.pushed.get(state.sessionId) ?? null, state)
    const whole: ChatPush = push.kind === 'full' ? push : { kind: 'full', state }
    this.deps.attachments.sendEach(keys, IPC.chatChanged, (wc) => [this.takeOwedWhole(wc, keys) ? whole : push])
    if (state.status === 'exited') this.pushed.delete(state.sessionId)
    else this.pushed.set(state.sessionId, state)
    this.observe(state)
  }

  /** Drops every exited chat that no window shows any more (and what is remembered about it). */
  sweep(): void {
    const { chats, attachments } = this.deps
    for (const state of chats.exitedStates()) {
      if (this.keysOf(state).some((key) => attachments.isAttached(key))) continue
      this.pushed.delete(state.sessionId)
      chats.forget(state.sessionId)
    }
  }

  /** Whether window `webContentsId` is owed a whole state of any of `keys`; settles the debt. */
  private takeOwedWhole(webContentsId: number, keys: readonly string[]): boolean {
    const owed = this.owedWhole.get(webContentsId)
    if (owed === undefined) return false
    let was = false
    for (const key of keys) if (owed.delete(key)) was = true
    if (owed.size === 0) this.owedWhole.delete(webContentsId)
    return was
  }

  private keysOf(state: ChatState): string[] {
    return state.previousSessionId === null ? [state.sessionId] : [state.sessionId, state.previousSessionId]
  }

  private observe(state: ChatState): void {
    const lifecycle = `${state.status === 'exited' ? 'exited' : 'running'}|${state.previousSessionId ?? ''}`
    const activity = chatActivity(state)
    const seen = this.announced.get(state.sessionId)
    this.announced.set(state.sessionId, { lifecycle, activity })
    if (seen?.lifecycle !== lifecycle) {
      this.deps.announce({
        sessionId: state.sessionId, previousSessionId: state.previousSessionId, running: state.status !== 'exited',
      })
    }
    if (seen?.activity !== activity) this.deps.activityChanged()
  }
}
