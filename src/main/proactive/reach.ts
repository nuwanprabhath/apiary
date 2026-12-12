import type { Importance, Reach } from '@shared/domain/proactive'

export const SLACK_GAP_MS = 30 * 60_000

/** One non-urgent Slack post per 30 minutes; the rest waits for the next post. */
export class ReachLimiter {
  private lastSlackAt: number | null = null
  /** What `lastSlackAt` was before the latest admit or drain, so a post that failed can be taken back. */
  private slackBefore: number | null = null
  private waiting: string[] = []
  constructor(private readonly now: () => number) {}

  /** A post that never went out does not count against the gap. */
  refund(): void { this.lastSlackAt = this.slackBefore }

  admit(reach: Reach, importance: Importance, kind: 'offer' | 'brief'): 'send' | 'batch' {
    if (reach !== 'slack') return 'send'
    const t = this.now()
    if (kind === 'brief' || importance === 'urgent' || this.lastSlackAt === null || t - this.lastSlackAt >= SLACK_GAP_MS) {
      this.slackBefore = this.lastSlackAt
      this.lastSlackAt = t
      return 'send'
    }
    return 'batch'
  }

  queue(offerId: string): void {
    if (!this.waiting.includes(offerId)) this.waiting.push(offerId)
  }

  /** The queued offers, once the gap has passed; empty otherwise. */
  drain(): string[] {
    if (this.waiting.length === 0) return []
    if (this.lastSlackAt !== null && this.now() - this.lastSlackAt < SLACK_GAP_MS) return []
    const out = this.waiting
    this.waiting = []
    this.slackBefore = this.lastSlackAt
    this.lastSlackAt = this.now()
    return out
  }
}
