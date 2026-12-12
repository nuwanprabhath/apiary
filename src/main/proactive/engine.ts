import type { Offer, Presence, Routine, Signal } from '@shared/domain/proactive'
import { subjectKey } from '@shared/domain/proactive'
import { errorMessage } from '@shared/errors'
import { log } from '../log/logger'
import type { Brief } from './slackFormat'

/** Where an offer or the brief goes; the container's adapters post to the app and to Slack. */
export interface Deliver {
  inApp(offer: Offer, notify: boolean): void
  slack(offer: Offer): Promise<void>
  slackBatch(offers: Offer[]): Promise<void>
  brief(b: Brief): Promise<void>
}

export interface EngineDeps {
  /** Whether a kind of processing may run now (privacy consent, pause); asked before each use. */
  allows: (feature: 'proactiveRegent' | 'proactiveSlack') => boolean
  now: () => number
  /** Sends Regent a proactive turn. */
  wake: (text: string) => Promise<void>
  /** The compact snapshot a wake carries, for the signals that caused it. */
  snapshot: (signals: Signal[]) => string
  presence: () => Presence
  /** True while Claude usage is over Regent's pause limit. */
  usagePaused: () => boolean
  deliver: Deliver
  routine: (id: string) => Routine | null
}

/**
 * Turns signals into wakes and offers into deliveries. This is the narrow surface the container
 * wires; the decision ladder, batching and routines are the engine's own.
 */
export class Engine {
  private routine: Routine | null = null
  private pausedUntil = 0

  constructor(private readonly d: EngineDeps) {}

  /** The routine whose wake is running now, or null. */
  currentRoutine(): Routine | null { return this.routine }

  async ingest(signal: Signal): Promise<void> {
    if (!this.d.allows('proactiveRegent') || this.d.usagePaused() || this.d.now() < this.pausedUntil) return
    this.routine =signal.kind === 'routineDue' && signal.subject.type === 'routine' ? this.d.routine(signal.subject.id) : null
    const line = `${signal.kind} ${subjectKey(signal.subject)}`
    try {
      await this.d.wake(`[Proactive signals ${this.d.presence().kind}]\n${this.d.snapshot([signal])}\n${line}`)
    } catch (e) {
      log.warn('proactive', 'wake failed', { error: errorMessage(e) })
    }
  }

  /** Regent made an offer: tell the person where they are. */
  async offered(offer: Offer): Promise<void> {
    const here = this.d.presence().kind === 'here' || this.d.presence().kind === 'inApiary'
    this.d.deliver.inApp(offer, offer.importance !== 'minor')
    if (here || !this.d.allows('proactiveSlack')) return
    await this.d.deliver.slack(offer)
  }

  presenceChanged(_prev: Presence, _next: Presence): void { /* the ladder re-decides what waited */ }

  async brief(b: Brief): Promise<string> {
    if (!this.d.allows('proactiveSlack')) return 'Slack is not allowed for proactive messages.'
    await this.d.deliver.brief(b)
    return 'Brief sent.'
  }

  /** The person edited an offer's text: Regent turns it into a new offer. */
  async offerEdited(offer: Offer, text: string): Promise<void> {
    if (!this.d.allows('proactiveRegent')) return
    await this.d.wake(`[Offer answer ${offer.id}] edit: ${text}`)
  }

  /** Holds every wake for `ms`. */
  pause(ms: number): void { this.pausedUntil = this.d.now() + ms }

  resume(): void { this.pausedUntil = 0 }

  dispose(): void { this.routine = null }
}
