import type { SlackApi, SlackFile, SlackMessage } from './slackApi'
import { ASK_AGAIN, AWAITING_MS, compareTs, isOwnerMessage, readAnswer } from './slackPoller'
import type { SlackStore } from './slackStore'
import { slackToPlain } from './slackText'
import type { SlackTasks } from './slackTasks'

export interface SlackAwaitingOptions {
  store: SlackStore
  api: SlackApi
  tasks: SlackTasks
  now: () => number
  /** Takes the message as a task; `handingOver` runs just before the first handler sees it. */
  carryOut: (channel: string, thread: string, text: string, files: readonly SlackFile[], handingOver: () => void) => Promise<void>
}

/** Messages that came in too long ago to act on unasked: the owner is asked "Still want it?", and the answer read. */
export class SlackAwaiting {
  /** In memory only: the newest reply of someone else seen in each thread awaiting an answer. */
  private readonly seen = new Map<string, string>()

  constructor(private readonly o: SlackAwaitingOptions) {}

  /** Whether `thread` waits for its answer: its owner's replies are then that answer and nothing else. */
  has(thread: string): boolean {
    return this.o.store.state.awaiting.some((a) => a.ts === thread)
  }

  async ask(channel: string, message: SlackMessage): Promise<void> {
    await this.o.api.post(channel, ASK_AGAIN, message.ts)
    this.o.store.update({ awaiting: [...this.o.store.state.awaiting, { ts: message.ts, text: slackToPlain(message.text), askedAt: this.o.now() }] })
  }

  /** Forgets questions too old to be answered. */
  dropOld(): void {
    const fresh = this.o.store.state.awaiting.filter((a) => this.o.now() - a.askedAt < AWAITING_MS)
    if (fresh.length !== this.o.store.state.awaiting.length) this.o.store.update({ awaiting: fresh })
  }

  /** Reads each thread whose `latest_reply` moved. `parents`: the channel's newest messages, by ts. */
  async read(channel: string, parents: ReadonlyMap<string, SlackMessage>): Promise<void> {
    for (const a of [...this.o.store.state.awaiting]) {
      const latest = parents.get(a.ts)?.latestReply ?? null
      const seen = this.seen.get(a.ts) ?? null
      if (latest === null || (seen !== null && compareTs(latest, seen) <= 0)) continue
      await this.readThread(channel, a.ts, seen, parents.get(a.ts)?.files ?? [])
    }
  }

  /**
   * `files`: the parent's, carried out with its text once the owner says yes. The answer counts as read only
   * once it is handed over or dropped, so a failure before that is tried again, and a handler that quit leaves
   * behind is not run a second time.
   */
  private async readThread(channel: string, thread: string, after: string | null, files: readonly SlackFile[]): Promise<void> {
    const replies = (await this.o.api.replies(channel, thread, after)).sort((a, b) => compareTs(a.ts, b.ts))
    for (const r of replies) {
      if (after !== null && compareTs(r.ts, after) <= 0) continue
      if (!isOwnerMessage(r, this.o.store.state.ownerId)) { this.seen.set(thread, r.ts); continue }
      const entry = this.o.store.state.awaiting.find((a) => a.ts === thread)
      if (entry === undefined) return
      const answered = (): void => { this.o.store.update({ awaiting: this.o.store.state.awaiting.filter((a) => a.ts !== thread) }) }
      const answer = readAnswer(slackToPlain(r.text))
      if (answer.kind === 'no') {
        await this.o.api.post(channel, 'Dropped.', thread)
        answered()
        return
      }
      const text = answer.kind === 'yes' ? entry.text : `${entry.text}\n${answer.text}`
      // The answer is not also a reply in the task's thread.
      const handingOver = (): void => { answered(); this.o.tasks.setLastReply(thread, r.ts) }
      await this.o.carryOut(channel, thread, text, answer.kind === 'yes' ? files : [...files, ...r.files], handingOver)
      return
    }
  }
}
