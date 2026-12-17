import { AUTO_CONTINUE_AFTER_RESET_MS, AUTO_CONTINUE_TEXT } from '@shared/autoContinue'
import { errorMessage } from '@shared/errors'
import type { SessionId } from '@shared/domain/ids'
import { log } from '../log/logger'
import { decodeEntry } from '../transcript/claudeEntry'
import { parseLimitReset, syntheticText } from './limitReset'

export interface LimitHit {
  /** When the limit resets (epoch ms). */
  resetsAt: number
  /** The person wrote to the session after the limit line. */
  answered: boolean
}

/** A prompt the person typed: a user entry that is not Claude Code's own (meta) and not only tool results. */
function isPrompt(line: string): boolean {
  if (!line.includes('"user"')) return false
  const entry = decodeEntry(line)
  if (entry?.type !== 'user' || entry.isMeta || entry.isSidechain) return false
  const content = entry.message?.content
  if (typeof content === 'string') return content.trim() !== ''
  return Array.isArray(content) && content.some((b) => b.type === 'text' && (b.text ?? '').trim() !== '')
}

/**
 * The session's latest "You've hit your limit" line (5-hour or weekly) in `tail`, the end of its
 * session file: when it resets, and whether a prompt followed it. Null when there is none, or its
 * time cannot be read.
 */
export function lastLimitHit(tail: string): LimitHit | null {
  const lines = tail.split('\n')
  let answered = false
  for (let i = lines.length - 1; i >= 0; i--) {
    const line = lines[i] ?? ''
    const found = syntheticText(line)
    if (found !== null) {
      const resetsAt = parseLimitReset(found.text, found.at)
      if (resetsAt === null) {
        log.info('schedule', 'auto continue: a limit line whose reset time could not be read')
        return null
      }
      return { resetsAt, answered }
    }
    if (!answered && isPrompt(line)) answered = true
  }
  return null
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
 * Auto continue after a usage limit: reads a session's file as it changes (chat and terminal write
 * the same limit line), and keeps one scheduled "continue" per session at the reset plus two
 * minutes. It rides the scheduled messages, so it is sent with Apiary closed too. No model is asked.
 */
export class AutoContinue {
  /**
   * The reset each session was last armed for, so a hit is acted on once per run: a cancelled one
   * is not armed again by the next write to the file. Invalidated by a hit with another reset.
   */
  private readonly handled = new Map<SessionId, number>()

  constructor(private readonly deps: AutoContinueDeps) {}

  private now(): number { return (this.deps.now ?? Date.now)() }

  async transcriptChanged(sessionId: SessionId, file: string): Promise<void> {
    try {
      const hit = lastLimitHit(this.deps.readTail(file))
      if (hit === null) return
      if (hit.answered) {
        if (this.deps.schedules.autoFor(sessionId) !== undefined) await this.deps.schedules.cancelAuto(sessionId)
        return
      }
      if (this.handled.get(sessionId) === hit.resetsAt || !this.deps.enabled(sessionId)) return
      const at = hit.resetsAt + AUTO_CONTINUE_AFTER_RESET_MS
      // A reset already gone by is an old hit; claude would have said so again if it still held.
      if (at <= this.now()) return
      await this.deps.schedules.setAuto(sessionId, AUTO_CONTINUE_TEXT, at)
      // Only once it is saved: a session Apiary has not listed yet is tried again on the next write.
      this.handled.set(sessionId, hit.resetsAt)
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
