import { AUTO_CONTINUE_AFTER_RESET_MS, AUTO_CONTINUE_TEXT } from '@shared/autoContinue'
import { errorMessage } from '@shared/errors'
import type { ChatState } from '@shared/domain/chat'
import type { SessionId } from '@shared/domain/ids'
import { log } from '../log/logger'
import { decodeEntry, type ClaudeEntry } from '../transcript/claudeEntry'
import { parseLimitReset, syntheticText } from './limitReset'

export interface LimitHit {
  /** When Claude wrote the limit line (epoch ms). */
  at: number
  /** When the limit resets (epoch ms). */
  resetsAt: number
  /** The session went on after the limit line: the person wrote, or Claude is working again. */
  answered: boolean
  /** When the person last wrote, before or after the limit line; null when `tail` holds no message of theirs. */
  promptedAt: number | null
}

/** What Claude Code records as the person's message though they typed no prompt: a task's end, a local command and its output. */
const NOT_TYPED = /^\s*<(?:task-notification|command-|local-command-)/

/** A prompt the person typed: a user entry that is not Claude Code's own and not only tool results. */
function isPrompt(entry: ClaudeEntry): boolean {
  if (entry.type !== 'user' || entry.isMeta || entry.isSidechain) return false
  const from = entry.origin?.kind
  if (from !== undefined && from !== 'human') return false
  const content = entry.message?.content
  const texts = typeof content === 'string' ? [content] : (content ?? []).map((b) => (b.type === 'text' ? b.text ?? '' : ''))
  return texts.some((text) => text.trim() !== '' && !NOT_TYPED.test(text))
}

/** Claude at work again: its own "continue" when the limit reset (a terminal's, 2.1.358), or a reply from a model. */
function isWorkingAgain(entry: ClaudeEntry): boolean {
  if (entry.isSidechain) return false
  if (entry.type === 'user') return entry.origin?.kind === 'auto-continuation'
  return entry.type === 'assistant' && entry.model !== undefined && entry.model !== '<synthetic>'
}

/**
 * The session's latest "You've hit your limit" line (5-hour or weekly) in `tail`, the end of its
 * session file. Null when there is none, or its time cannot be read.
 */
export function lastLimitHit(tail: string): LimitHit | null {
  let hit: Pick<LimitHit, 'at' | 'resetsAt'> | null = null
  let answered = false
  let promptedAt: number | null = null
  for (const line of tail.split('\n').reverse()) {
    if (hit !== null && promptedAt !== null) break
    const found: ReturnType<typeof syntheticText> = hit === null ? syntheticText(line) : null
    if (found !== null) {
      const resetsAt: number | null = parseLimitReset(found.text, found.at)
      if (resetsAt === null) {
        log.info('schedule', 'auto continue: a limit line whose reset time could not be read')
        return null
      }
      hit = { at: found.at, resetsAt }
      continue
    }
    if (!line.includes('"user"') && !line.includes('"assistant"')) continue
    const entry = decodeEntry(line)
    if (entry === null) continue
    const prompt = isPrompt(entry)
    if (prompt && promptedAt === null) promptedAt = Date.parse(entry.timestamp ?? '') || null
    if (hit === null && (prompt || isWorkingAgain(entry))) answered = true
  }
  return hit === null ? null : { ...hit, answered, promptedAt }
}

/** The usage limit a chat's last turn stopped at, once it is known when that lifts; null for any other. */
export function limitInChat({ ended, lastTurn }: Pick<ChatState, 'ended' | 'lastTurn'>): LimitHit | null {
  if (ended?.reason !== 'quota' || ended.resetsAtMs === null) return null
  const at = lastTurn?.endedAt ?? 0
  return { at, resetsAt: ended.resetsAtMs, answered: false, promptedAt: lastTurn === null ? null : at - lastTurn.durationMs }
}

export interface AutoContinueDeps {
  /** Whether auto continue is on for the session: its own choice, else the global setting. */
  enabled: (sessionId: SessionId) => boolean
  schedules: {
    autoFor(sessionId: SessionId): { at: number } | undefined
    autoSessions(): SessionId[]
    setAuto(sessionId: SessionId, text: string, at: number): Promise<unknown>
    cancelAuto(sessionId: SessionId): Promise<void>
  }
  /** The end of a session file ('' when it is gone). */
  readTail: (file: string) => string
  now?: () => number
}

/**
 * Auto continue after a usage limit: reads a session's file as it changes (Claude's chat and terminal
 * write the same limit line) or hears its chat, for an agent whose file has no such line. Keeps one
 * scheduled "continue" per session at the reset plus two minutes. It rides the scheduled messages, so it is sent with Apiary closed too. No model is asked.
 */
export class AutoContinue {
  /**
   * The hit each session was last armed for, so it is acted on once per run: a cancelled one is not
   * armed again by the next write to the file. Invalidated by a hit with another reset, or one the
   * person ran into by writing again.
   */
  private readonly handled = new Map<SessionId, LimitHit>()

  constructor(private readonly deps: AutoContinueDeps) {}

  private now(): number { return (this.deps.now ?? Date.now)() }

  private isHandled(sessionId: SessionId, hit: LimitHit): boolean {
    const before = this.handled.get(sessionId)
    return before?.resetsAt === hit.resetsAt && (hit.promptedAt === null || hit.promptedAt <= before.at)
  }

  async transcriptChanged(sessionId: SessionId, file: string): Promise<void> {
    await this.follow(sessionId, () => {
      const hit = lastLimitHit(this.deps.readTail(file))
      return hit?.answered === true ? 'went-on' : hit
    })
  }

  async chatChanged(chat: ChatState): Promise<void> {
    await this.follow(chat.sessionId, () => (chat.status === 'busy' ? 'went-on' : limitInChat(chat)))
  }

  private async follow(sessionId: SessionId, read: () => LimitHit | 'went-on' | null): Promise<void> {
    try {
      const hit = read()
      if (hit === null) return
      if (hit === 'went-on') {
        if (this.deps.schedules.autoFor(sessionId) === undefined) return
        await this.deps.schedules.cancelAuto(sessionId)
        log.info('schedule', 'auto continue cancelled: the session went on', { sessionId })
        return
      }
      if (this.isHandled(sessionId, hit) || !this.deps.enabled(sessionId)) return
      const at = hit.resetsAt + AUTO_CONTINUE_AFTER_RESET_MS
      // A reset already gone by is an old hit; claude would have said so again if it still held.
      if (at <= this.now()) return
      await this.deps.schedules.setAuto(sessionId, AUTO_CONTINUE_TEXT, at)
      // Only once it is saved: a session Apiary has not listed yet is tried again on the next write.
      this.handled.set(sessionId, hit)
      log.info('schedule', 'auto continue armed', { sessionId, at })
    } catch (error) {
      log.warn('schedule', 'auto continue could not arm', { sessionId, error: errorMessage(error) })
    }
  }

  /** After a settings change: a session whose auto continue is now off loses its pending one. */
  async review(): Promise<void> {
    for (const sessionId of this.deps.schedules.autoSessions()) {
      if (!this.deps.enabled(sessionId)) await this.deps.schedules.cancelAuto(sessionId)
    }
  }

  async sessionRemoved(sessionId: SessionId): Promise<void> {
    this.handled.delete(sessionId)
    await this.deps.schedules.cancelAuto(sessionId)
  }
}
