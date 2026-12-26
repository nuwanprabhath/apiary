/** What an Antigravity chat keeps of its conversation: written in order, and compared with a load's replay. */
import { existsSync } from 'node:fs'
import type { SessionId } from '@shared/domain/ids'
import type { TranscriptMessage } from '@shared/domain/transcript'
import { fireAndForget } from '../../log/fireAndForget'
import { forEachMessageFrom } from '../../transcript/transcriptLines'
import type { SessionJournal } from '../journal/types'

/** An item waiting for the ones before it: a tool call is written with its result. */
interface Unwritten { message: TranscriptMessage; done: boolean }

export class JournalWriter {
  private unwritten: Unwritten[] = []
  private readonly handedOver = new Set<string>()
  private journalled: Promise<unknown> = Promise.resolve()

  constructor(private readonly journal: SessionJournal, private readonly sessionId: () => SessionId) {}

  /** Resolves once everything handed over so far is on disk. */
  get written(): Promise<unknown> {
    return this.journalled
  }

  /** A message with a known id replaces the one still waiting; agy may go on updating a call that is written already. */
  keep(message: TranscriptMessage): void {
    if (this.handedOver.has(message.uuid)) return
    const use = message.blocks.find((b) => b.type === 'tool_use')
    const result = message.blocks.find((b) => b.type === 'tool_result')
    if (result !== undefined) {
      for (const item of this.unwritten) if (item.message.blocks.some((b) => b.type === 'tool_use' && b.id === result.toolUseId)) item.done = true
    }
    const at = this.unwritten.findIndex((u) => u.message.uuid === message.uuid)
    if (at === -1) this.unwritten.push({ message, done: use === undefined })
    else this.unwritten[at] = { message, done: this.unwritten[at]?.done === true }
    this.write()
  }

  /** The turn is over: what never finished is written as it is. */
  flush(): void {
    for (const item of this.unwritten) item.done = true
    this.write()
  }

  private write(): void {
    const ready: TranscriptMessage[] = []
    while (this.unwritten[0]?.done === true) ready.push(...this.unwritten.splice(0, 1).map((u) => u.message))
    if (ready.length === 0) return
    for (const m of ready) this.handedOver.add(m.uuid)
    this.journalled = Promise.all([this.journalled, this.journal.append(this.sessionId(), ready)])
    fireAndForget(this.journalled, 'chat')
  }
}

export async function messagesInJournal(file: string): Promise<TranscriptMessage[]> {
  const out: TranscriptMessage[] = []
  if (existsSync(file)) await forEachMessageFrom(file, 0, (m) => { out.push(m) })
  return out
}
