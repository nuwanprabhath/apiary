import { isFiniteNumber, isRecord } from '@shared/guards'
import { errorMessage } from '@shared/errors'
import { asSessionId, type SessionId } from '@shared/domain/ids'
import { REGENT_MESSAGE_STATES, type RegentMessageState } from '@shared/domain/regentMessages'
import { JsonStore } from '../fs/jsonStore'
import { log } from '../log/logger'

/** A session Regent watches with no Slack task. */
export interface AloneWatch {
  sessionId: SessionId
  /** The opening words, lower case, of answers it asked not to hear; null hears every turn. */
  opening: string | null
  /** When it was asked for, or last had news. */
  lastEventAt: number
}

const SENT_HOW = ['sent', 'queued', 'typed', 'blocked', 'none'] as const

/** One message Regent sent into a session, and what became of it. */
export interface SentMessage {
  id: string
  sessionId: SessionId
  at: number
  /** How it went out (`SendResult`); `none` when nothing did. */
  how: (typeof SENT_HOW)[number]
  state: RegentMessageState
  /** Its first characters, without the `[From Regent]` label. */
  text: string
  /** Why nothing was sent; null for any other state. */
  why: string | null
  /** Regent was told it was not received. */
  told: boolean
}

export interface RegentRecordFile { watches: AloneWatch[]; messages: SentMessage[] }

function parseWatch(v: unknown): AloneWatch | null {
  if (!isRecord(v) || typeof v.sessionId !== 'string' || !isFiniteNumber(v.lastEventAt)) return null
  return { sessionId: asSessionId(v.sessionId), opening: typeof v.opening === 'string' && v.opening !== '' ? v.opening : null, lastEventAt: v.lastEventAt }
}

function parseSent(v: unknown): SentMessage | null {
  if (!isRecord(v) || typeof v.id !== 'string' || typeof v.sessionId !== 'string' || typeof v.text !== 'string' || !isFiniteNumber(v.at)) return null
  const state = REGENT_MESSAGE_STATES.find((s) => s === v.state)
  const how = SENT_HOW.find((h) => h === v.how)
  if (state === undefined || how === undefined) return null
  return { id: v.id, sessionId: asSessionId(v.sessionId), at: v.at, how, state, text: v.text, why: typeof v.why === 'string' ? v.why : null, told: v.told === true }
}

const listOf = <T>(v: unknown, parse: (x: unknown) => T | null): T[] => (Array.isArray(v) ? v.map(parse).filter((x): x is T => x !== null) : [])

/** `regent-sessions.json` (mode 0600): the sessions Regent watches with no Slack task, and what became of each message it sent. */
export class RegentRecordStore {
  private readonly file: JsonStore<RegentRecordFile>
  private data: RegentRecordFile

  constructor(path: string) {
    this.file = new JsonStore<RegentRecordFile>({
      file: path, version: 1, private: true,
      parse: (raw) => (isRecord(raw) ? { watches: listOf(raw.watches, parseWatch), messages: listOf(raw.messages, parseSent) } : { watches: [], messages: [] }),
      fallback: () => ({ watches: [], messages: [] }),
    })
    this.data = this.file.load()
  }

  read(): Readonly<RegentRecordFile> { return this.data }

  /** Changes what is kept and writes it. A failed write is logged, never thrown: the message it records has already gone out. */
  update(change: Partial<RegentRecordFile>): void {
    this.data = { ...this.data, ...change }
    try {
      this.file.save(this.data)
    } catch (e) {
      log.warn('driving', "could not write Regent's watches and messages", { error: errorMessage(e).slice(0, 120) })
    }
  }
}
