import { randomUUID } from 'node:crypto'
import type { ResidentMessage } from '@shared/domain/residents'
import { namedByUser } from './namedByUser'
import { withAnswer, type QuietTrigger } from './residentMessages'
import type { ResidentSpace } from './residentSpace'

/** The conversation the popup shows, kept in memory and in `history.json` alike; every message added or changed goes to `onMessage`. */
export class ResidentHistory {
  private messages: ResidentMessage[]

  constructor(private readonly space: ResidentSpace, private readonly onMessage: (message: ResidentMessage) => void) {
    this.messages = space.loadHistory()
  }

  all(): ResidentMessage[] { return this.messages }

  /** Whether a message the person typed in this chat names MR `iid` (`namedByUser`). */
  userNamed(iid: number): boolean { return namedByUser(this.messages, iid) }

  add(message: ResidentMessage): void {
    this.save([...this.messages, message])
    this.onMessage(message)
  }

  /** Adds a finished assistant message no model wrote (a quick action's output). */
  appendAssistant(text: string): void {
    this.add({ id: randomUUID(), role: 'assistant', text, at: Date.now(), streaming: false })
  }

  /** Adds the person's choice of a quick action, by its label, so the chat shows what was asked. */
  appendAction(label: string): void {
    this.add({ id: randomUUID(), role: 'user', text: label, at: Date.now(), streaming: false, action: true })
  }

  /** Adds a turn's finished answer, hiding it and the note that asked for it when the turn was `quiet`. */
  answer(turnMessage: ResidentMessage, text: string, quiet: QuietTrigger | null): ResidentMessage {
    const { messages, done, hidden } = withAnswer(this.messages, turnMessage, text, quiet)
    this.messages = messages
    if (hidden !== null) this.onMessage(hidden)
    this.space.saveHistory(messages)
    this.onMessage(done)
    return done
  }

  /** Drops what was written before `cutoffMs` (epoch) from memory and disk alike, so the next write cannot bring it back; returns how many went. */
  pruneOlderThan(cutoffMs: number): number {
    const kept = this.messages.filter((m) => m.at >= cutoffMs)
    const dropped = this.messages.length - kept.length
    if (dropped > 0) this.save(kept)
    return dropped
  }

  clear(): void { this.save([]) }

  private save(messages: ResidentMessage[]): void {
    this.messages = messages
    this.space.saveHistory(messages)
  }
}
