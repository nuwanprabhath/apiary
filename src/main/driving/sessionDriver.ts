import { createHash } from 'node:crypto'
import { sentByRegent, type ChatDecision, type ChatPermissionRequest, type ChatState, type SendResult } from '@shared/domain/chat'
import type { WorktreeCreateRequest } from '@shared/domain/git'
import type { ProviderId, SessionId, SessionProvider } from '@shared/domain/ids'
import { screenProfile } from '@shared/providers'
import { errorMessage } from '@shared/errors'
import { forkLabel } from '@shared/forkLabel'
import type { ChatService } from '../chat/chatService'
import { SessionOpenElsewhereError } from '../chat/openElsewhere'
import { log } from '../log/logger'
import { checkText, cutEventText, finalText, pendingQuestion, promptLines } from './driverText'
import { TerminalTurns, TURN_POLL_MS, type TerminalTurnsDeps } from './terminalTurns'

export interface DriveFolder {
  id: string
  name: string
  branch: string | null
  isRepo: boolean
  /** For a worktree: the name of the repository it belongs to. */
  worktreeOf: string | null
}

export type SessionEvent =
  /** A turn ended. `text` is its final assistant text ('' when it ended with none); `backgroundTasks` how many tasks it left running. */
  | { kind: 'turn-ended'; sessionId: SessionId; title: string; text: string; backgroundTasks: number; interrupted: boolean }
  /** The session asks permission, or asks a question (`request.toolName === 'AskUserQuestion'`). */
  | { kind: 'permission'; sessionId: SessionId; title: string; request: ChatPermissionRequest }
  /** A terminal session it drives waits on a prompt (a permission box, a menu, a form): `screen` is the prompt's visible lines. */
  | { kind: 'prompt'; sessionId: SessionId; title: string; screen: string }
  /** A request went away without the driver answering it (answered at the desk, or cancelled). */
  | { kind: 'permission-gone'; sessionId: SessionId; requestId: string }
  /** Its chat ended. */
  | { kind: 'stopped'; sessionId: SessionId; title: string; reason: string | null }
  /** The chat moved to a new session (`/clear`). */
  | { kind: 'moved'; sessionId: SessionId; from: SessionId }

/** A folder as main knows it; the driver turns `path` into an opaque id and never hands the path out. */
export interface FolderSource {
  path: string
  name: string
  branch: string | null
  isRepo: boolean
  worktreeOf: string | null
}

export interface SessionDriverDeps {
  chat: Pick<ChatService, 'start' | 'startNew' | 'startIn' | 'startFork' | 'send' | 'interrupt' | 'respond' | 'state' | 'terminalBusy' | 'onState'>
  /** Pastes the text into the session's terminal and sends it (`TerminalService.sendPrompt`), as the chat box does for a terminal tab. */
  typeIntoTerminal: (sessionId: SessionId, text: string) => Promise<void>
  /** The session the store knows (not archived), with the title the sidebar shows; null otherwise. */
  session: (id: SessionId) => { title: string } | null
  /** Every project the store knows that still exists on disk. */
  folders: () => FolderSource[]
  /** `GitService.createWorktree`: the new worktree's path, after the dialog's own checks. */
  createWorktree: (folderPath: string, request: WorktreeCreateRequest) => Promise<string>
  /** A new worktree as a folder (its path is main's own, from git). */
  describeFolder: (path: string, repoName: string) => FolderSource
  /** Shows the session's tab; a failure is logged by the driver. */
  openSession: (id: SessionId) => void
  /** Sets the title the sidebar and Regent's tools show for a session (`SessionStore.setCustomTitle`). */
  setTitle?: (id: SessionId, title: string) => void
  /** Asks the catalog for a scoped refresh, so a new session's file is scanned. */
  refresh: () => Promise<void>
  /** Told when Regent sends into a session (existing or new), for the "Regent nudged" marker. */
  nudged?: (sessionId: SessionId) => void
  /** Told how each message went, with Regent's own text (no label): to a known session, whether it went or not. */
  sent?: (sessionId: SessionId, text: string, how: SendResult | { failed: string }) => void
  /** The session's provider; Claude when not given or not known. */
  providerOf?: (sessionId: SessionId) => SessionProvider | null
  /** Throws, naming the provider, when the session's is switched off. */
  requireEnabled?: (sessionId: SessionId) => void
  /** The rendered screen of the session's terminal; null when it has none. Without it terminals are not read. */
  terminalScreen?: (sessionId: SessionId) => string | null
  /** Writes keys to the session's terminal as typed (no Enter), for a menu's digit. */
  typeKey?: (sessionId: SessionId, keys: string) => void
  /** What tells a watched session's turn ends where no chat runs it; without it only chats report them. */
  terminalTurns?: Pick<TerminalTurnsDeps, 'statuses' | 'endedTurn'>
  every?: (fn: () => void, ms: number) => () => void
  now: () => number
  sleep: (ms: number) => Promise<void>
}

const KNOWN_WAIT_MS = 60_000
const PROMPT_POLL_MS = 20_000
interface Watch {
  busy: boolean
  /** The driver's `interrupt` was sent during the turn in progress. */
  interrupting: boolean
  since: number | null
  /** Request ids open now, and those the driver answered (their going away is not news). */
  open: Set<string>
  answered: Set<string>
  stopped: boolean
  /** The prompt text last reported for a terminal; null while none shows. */
  promptSeen: string | null
}

const folderId = (path: string): string => createHash('sha256').update(path).digest('hex').slice(0, 12)

/**
 * Acts on sessions for something that is not at the keyboard (Regent): sends a message, starts a
 * session, interrupts, answers a permission request, and says what watched sessions do. A driven
 * session always runs as a chat. Folders are named by opaque ids: no method takes or returns a path.
 */
export class SessionDriver {
  private readonly watches = new Map<SessionId, Watch>()
  private readonly listeners = new Set<(event: SessionEvent) => void>()
  private readonly unsubscribe: () => void
  private disposed = false
  /** Stops the timers that read terminals; set while any session is watched. */
  private stopTimers: (() => void) | null = null
  private readonly turns: TerminalTurns | null

  constructor(private readonly deps: SessionDriverDeps) {
    this.unsubscribe = deps.chat.onState((state) => { this.heard(state) })
    this.turns = deps.terminalTurns === undefined ? null : new TerminalTurns({
      ...deps.terminalTurns, now: deps.now,
      following: () => this.watched().filter((id) => this.liveChat(id) === null),
      ended: (sessionId, turn) => {
        this.emit({ kind: 'turn-ended', sessionId, title: this.titleOf(sessionId), ...turn, text: cutEventText(turn.text) })
      },
    })
  }

  folders(): DriveFolder[] {
    return this.deps.folders().map((f) => this.toDrive(f))
  }

  /**
   * Everything the driver sends is Regent's: it goes out as `[From Regent] …` and counts as a nudge.
   * A terminal mid-turn gets it pasted in, as the person's chat box does, and claude takes it in
   * when the turn ends ('typed'); taking the terminal over would stop that turn. A session open in
   * a program Apiary does not own gets nothing (`elsewhere`): it would take a second claude on it.
   */
  async send(sessionId: SessionId, raw: string): Promise<SendResult> {
    checkText(raw)
    this.requireSession(sessionId)
    try {
      const how = await this.deliver(sessionId, sentByRegent(raw))
      this.deps.sent?.(sessionId, raw, how)
      return how
    } catch (e) {
      this.deps.sent?.(sessionId, raw, { failed: errorMessage(e) })
      throw e
    }
  }

  private async deliver(sessionId: SessionId, text: string): Promise<SendResult> {
    this.deps.requireEnabled?.(sessionId)
    const live = this.liveChat(sessionId)
    if (live !== null) {
      this.deps.nudged?.(sessionId)
      this.deps.chat.send(sessionId, text)
      this.open(sessionId)
      const waitingOn = pendingQuestion(live)
      if (waitingOn !== null) return { blocked: waitingOn }
      return live.status === 'busy' ? 'queued' : 'sent'
    }
    const onScreen = this.promptOn(sessionId)
    if (onScreen !== null) return { blocked: onScreen }
    if (!(await this.deps.chat.terminalBusy(sessionId)).busy) {
      try {
        await this.deps.chat.start(sessionId, { takeOver: true })
      } catch (e) {
        if (e instanceof SessionOpenElsewhereError) return { elsewhere: { where: e.where, status: e.status } }
        throw e
      }
      this.deps.nudged?.(sessionId)
      this.deps.chat.send(sessionId, text)
      this.open(sessionId)
      return 'sent'
    }
    this.deps.nudged?.(sessionId)
    await this.deps.typeIntoTerminal(sessionId, text)
    this.open(sessionId)
    return 'typed'
  }

  async startSession(
    folderId_: string, raw: string, worktree?: WorktreeCreateRequest,
    opts?: { investigate?: boolean; onSessionId?: (sessionId: SessionId) => void; title?: string; provider?: ProviderId },
  ): Promise<{ sessionId: SessionId; folder: DriveFolder }> {
    checkText(raw)
    const text = sentByRegent(raw)
    const base = this.findFolder(folderId_)
    const target = worktree === undefined ? base : this.deps.describeFolder(await this.deps.createWorktree(base.path, worktree), base.name)
    const sessionId = await this.startChatIn(target.path, opts)
    // Watched before the first message goes, so a first turn that ends before the store knows the session is still heard.
    this.track(sessionId)
    this.deps.nudged?.(sessionId)
    this.deps.chat.send(sessionId, text)
    this.deps.sent?.(sessionId, raw, 'sent')
    await this.untilKnown(sessionId)
    if (opts?.title !== undefined) this.deps.setTitle?.(sessionId, opts.title)
    this.open(sessionId)
    log.info('driving', 'session started', { sessionId, worktree: worktree !== undefined })
    return { sessionId, folder: this.toDrive(target) }
  }

  /** A new chat in `path`: Claude's unless a provider is named. */
  private async startChatIn(
    path: string, opts?: { investigate?: boolean; onSessionId?: (sessionId: SessionId) => void; provider?: ProviderId },
  ): Promise<SessionId> {
    const { chat } = this.deps
    if (opts?.provider !== undefined && opts.provider !== 'claude') {
      // An investigation's restrictions are Claude Code's own.
      if (opts.investigate === true) throw new Error('Only Claude can run an investigation.')
      const { sessionId } = await chat.startIn(path, opts.provider)
      if (sessionId === null) throw new Error('The new chat has no session.')
      return sessionId
    }
    const started = opts?.investigate === true
      ? await chat.startNew(path, { investigate: true, ...(opts.onSessionId !== undefined ? { onSessionId: opts.onSessionId } : {}) })
      : await chat.startNew(path)
    return started.sessionId
  }

  /** Sends to a chat on a fork of the session, which stays as it is wherever it runs; the fork is watched and its tab opened. */
  async sendToFork(parent: SessionId, raw: string): Promise<SessionId> {
    checkText(raw)
    this.requireSession(parent)
    const title = this.titleOf(parent)
    const { sessionId } = await this.deps.chat.startFork(parent)
    this.track(sessionId)
    this.deps.nudged?.(sessionId)
    this.deps.chat.send(sessionId, sentByRegent(raw))
    this.deps.sent?.(sessionId, raw, 'sent')
    await this.untilKnown(sessionId)
    this.deps.setTitle?.(sessionId, forkLabel(title))
    this.open(sessionId)
    log.info('driving', 'sent to a fork', { sessionId, parent })
    return sessionId
  }

  interrupt(sessionId: SessionId): void {
    const w = this.watches.get(sessionId)
    if (w !== undefined) w.interrupting = true
    this.deps.chat.interrupt(sessionId)
  }

  /** `gone`: it was answered elsewhere, or taken back. Throws when the answer was not taken: the request still waits, and can be answered again. */
  answer(sessionId: SessionId, requestId: string, decision: ChatDecision): 'taken' | 'gone' {
    const answered = this.watches.get(sessionId)?.answered
    const before = answered?.has(requestId) === true
    // Before the answer: the request can go while it is given.
    answered?.add(requestId)
    let how: ReturnType<ChatService['respond']> = 'open'
    try {
      how = this.deps.chat.respond(sessionId, requestId, decision)
    } finally {
      if (!before && (how === 'open' || how === 'gone')) answered?.delete(requestId)
    }
    if (how === 'open') throw new Error('The agent did not take that answer.')
    return how
  }

  watch(sessionId: SessionId): void {
    this.requireSession(sessionId)
    this.track(sessionId)
  }

  /** Starts watching without asking the store: a new session is unknown to it until its file is scanned. */
  private track(sessionId: SessionId): void {
    if (this.watches.has(sessionId)) return
    const state = this.deps.chat.state(sessionId)
    this.watches.set(sessionId, {
      busy: state?.status === 'busy', interrupting: false, since: state === null ? null : this.deps.now(),
      open: new Set(state?.permissions.map((p) => p.requestId) ?? []), answered: new Set(), stopped: state?.status === 'exited', promptSeen: null,
    })
    this.startPolling()
  }

  unwatch(sessionId: SessionId): void {
    this.watches.delete(sessionId)
    this.stopPollingIfIdle()
  }

  /** What the session waits on the owner for now: a chat's open permission request or form, or a terminal's prompt; null when nothing. */
  waitingOn(sessionId: SessionId): string | null {
    const live = this.liveChat(sessionId)
    return live !== null ? pendingQuestion(live) : this.promptOn(sessionId)
  }

  private liveChat(sessionId: SessionId): ChatState | null {
    const state = this.deps.chat.state(sessionId)
    return state === null || state.status === 'exited' ? null : state
  }

  /** The text of the prompt a terminal session shows now, or null (no terminal, or no prompt). */
  private promptOn(sessionId: SessionId): string | null {
    if (this.liveChat(sessionId) !== null) return null
    const screen = this.deps.terminalScreen?.(sessionId) ?? null
    const profile = screenProfile(this.deps.providerOf?.(sessionId) ?? 'claude')
    if (screen === null || profile.explain(screen, 0, this.deps.now(), true).status !== 'waiting') return null
    return promptLines(screen)
  }

  private startPolling(): void {
    if (this.stopTimers !== null) return
    const every = this.deps.every ?? ((fn, ms) => { const t = setInterval(fn, ms); return () => { clearInterval(t) } })
    const { turns } = this
    const stops = [
      ...(this.deps.terminalScreen === undefined ? [] : [every(() => { this.checkPrompts() }, PROMPT_POLL_MS)]),
      ...(turns === null ? [] : [every(() => { void turns.look() }, TURN_POLL_MS)]),
    ]
    this.stopTimers = () => { for (const stop of stops) stop() }
    // The first look now, so a turn under way is seen before it can end.
    void turns?.look()
  }

  private stopPollingIfIdle(): void {
    if (this.watches.size > 0 || this.stopTimers === null) return
    this.stopTimers()
    this.stopTimers = null
  }

  /** Reports each watched terminal whose screen turned to a prompt, once per distinct prompt. */
  private checkPrompts(): void {
    for (const [sessionId, w] of [...this.watches]) {
      if (w.stopped) continue
      const screen = this.promptOn(sessionId)
      if (screen === null) { w.promptSeen = null; continue }
      if (screen === w.promptSeen) continue
      w.promptSeen = screen
      w.since = this.deps.now()
      this.emit({ kind: 'prompt', sessionId, title: this.titleOf(sessionId), screen })
    }
  }

  /**
   * Answers what a driven session waits on. A terminal: refused unless its screen shows a prompt
   * now; `choice` types that digit, and `text` is refused, since the Enter after it would take the
   * highlighted option. A chat: `requestId` and `allow` answer
   * that open permission request. Says what happened.
   */
  async answerPrompt(sessionId: SessionId, a: { choice?: number; text?: string; requestId?: string; allow?: boolean }): Promise<string> {
    this.requireSession(sessionId)
    const title = this.titleOf(sessionId)
    if (this.liveChat(sessionId) !== null) {
      if (a.requestId === undefined || a.allow === undefined) throw new Error('This session is a chat: give requestId and allow.')
      if (this.answer(sessionId, a.requestId, a.allow ? { behavior: 'allow' } : { behavior: 'deny' }) === 'gone') throw new Error(`${title} has no open request ${a.requestId}.`)
      return `${a.allow ? 'Allowed' : 'Denied'} request ${a.requestId} in ${title}.`
    }
    const { choice } = a
    if (a.text !== undefined || choice === undefined) throw new Error(`${title} runs in a terminal, where only \`choice\` (the option's number) answers a prompt; nothing was typed.`)
    if (this.promptOn(sessionId) === null) throw new Error(`${title} shows no prompt on its screen now, so nothing was typed.`)
    if (this.deps.typeKey === undefined) throw new Error('Typing into a terminal is not available here.')
    this.deps.typeKey(sessionId, String(choice))
    await this.deps.sleep(1500)
    const w = this.watches.get(sessionId)
    const after = this.promptOn(sessionId)
    if (w !== undefined) w.promptSeen = after
    const did = `Chose option ${String(choice)} in ${title}`
    return after === null ? `${did}; the prompt is gone.` : `${did}; the screen still shows a prompt: ${after.split('\n')[0] ?? ''}`
  }
  watched(): SessionId[] { return [...this.watches.keys()] }

  stateOf(sessionId: SessionId): { title: string; status: 'working' | 'waiting' | 'idle' | 'stopped' | 'unknown'; since: number | null } {
    const w = this.watches.get(sessionId)
    const title = this.titleOf(sessionId)
    if (w === undefined) return { title, status: 'unknown', since: null }
    const inTerminal = this.liveChat(sessionId) === null ? this.turns?.busy(sessionId) ?? null : null
    if (inTerminal !== null) return { title, status: inTerminal ? 'working' : 'idle', since: null }
    if (w.stopped) return { title, status: 'stopped', since: w.since }
    if (w.open.size > 0) return { title, status: 'waiting', since: w.since }
    return { title, status: w.busy ? 'working' : 'idle', since: w.since }
  }

  onEvent(listener: (event: SessionEvent) => void): () => void {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  dispose(): void {
    this.disposed = true
    this.unsubscribe()
    this.listeners.clear()
    this.watches.clear()
    this.stopPollingIfIdle()
  }

  private emit(event: SessionEvent): void {
    for (const listener of [...this.listeners]) listener(event)
  }

  private titleOf(id: SessionId): string { return this.deps.session(id)?.title ?? id.slice(0, 8) }

  private requireSession(id: SessionId): void {
    if (this.deps.session(id) === null) throw new Error(`Unknown session: ${id}`)
  }

  private findFolder(id: string): FolderSource {
    const found = this.deps.folders().find((f) => folderId(f.path) === id)
    if (found === undefined) throw new Error(`Unknown folder: ${id}`)
    return found
  }

  private toDrive(f: FolderSource): DriveFolder {
    return { id: folderId(f.path), name: f.name, branch: f.branch, isRepo: f.isRepo, worktreeOf: f.worktreeOf }
  }

  private open(id: SessionId): void {
    try { this.deps.openSession(id) } catch (e) { log.warn('driving', 'could not open the session tab', { sessionId: id, error: errorMessage(e) }) }
  }

  /** A new session is unknown to the store until its file is scanned: wait, asking for a scan now and then. */
  private async untilKnown(sessionId: SessionId): Promise<void> {
    const startedAt = this.deps.now()
    for (let i = 0; this.deps.now() - startedAt < KNOWN_WAIT_MS && !this.disposed; i++) {
      if (this.deps.session(sessionId) !== null) return
      if (i % 5 === 2) await this.deps.refresh().catch((e: unknown) => { log.warn('driving', 'refresh failed', { error: errorMessage(e) }) })
      await this.deps.sleep(1000)
    }
    if (this.deps.session(sessionId) === null) throw new Error(`The new session ${sessionId} was not found after 60 seconds.`)
  }

  private heard(state: ChatState): void {
    const from = state.previousSessionId
    if (from !== null && this.watches.has(from) && !this.watches.has(state.sessionId)) {
      const moved = this.watches.get(from)
      if (moved !== undefined) {
        this.watches.delete(from)
        this.watches.set(state.sessionId, moved)
        this.emit({ kind: 'moved', sessionId: state.sessionId, from })
      }
    }
    const w = this.watches.get(state.sessionId)
    if (w === undefined) return
    if (w.stopped) {
      if (state.status === 'exited') return
      // Its chat was started again.
      Object.assign(w, { stopped: false, busy: false, interrupting: false })
    }
    const title = this.titleOf(state.sessionId)
    const now = new Set(state.permissions.map((p) => p.requestId))
    for (const request of state.permissions) {
      if (!w.open.has(request.requestId)) { w.open.add(request.requestId); w.since = this.deps.now(); this.emit({ kind: 'permission', sessionId: state.sessionId, title, request }) }
    }
    for (const id of [...w.open]) {
      if (now.has(id)) continue
      w.open.delete(id)
      if (!w.answered.delete(id)) this.emit({ kind: 'permission-gone', sessionId: state.sessionId, requestId: id })
    }
    if (state.status === 'exited') {
      w.stopped = true
      this.emit({ kind: 'stopped', sessionId: state.sessionId, title, reason: state.error })
      return
    }
    const busy = state.status === 'busy'
    if (busy !== w.busy) w.since = this.deps.now()
    if (w.busy && state.status === 'idle') {
      const interrupted = w.interrupting
      w.interrupting = false
      this.emit({
        kind: 'turn-ended', sessionId: state.sessionId, title, text: cutEventText(finalText(state)),
        backgroundTasks: state.backgroundTasks?.length ?? 0, interrupted,
      })
    }
    w.busy = busy
  }
}
