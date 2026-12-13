import type { Offer, OfferAnswer, OfferState } from '@shared/domain/proactive'

export type OfferEvent =
  | { kind: 'answer'; via: 'slack' | 'apiary'; answer: OfferAnswer }
  | { kind: 'delegated' }
  | { kind: 'report'; text: string }
  | { kind: 'expire' }
  | { kind: 'withdraw' }
  | { kind: 'supersede'; why: string }

export interface Transition {
  offer: Offer
  /** `execute`: run `offer.choices[offer.chosen]`. `toRegent`: hand an edit to Regent. */
  effect: 'none' | 'execute' | 'toRegent'
  /** A line for whoever answered, when the answer changed nothing or was refused. */
  reply?: string
}

const OPEN: readonly OfferState[] = ['offered']
const LIVE: readonly OfferState[] = ['offered', 'approved', 'edited', 'delegated']
const via = (v: 'slack' | 'apiary'): string => (v === 'slack' ? 'Slack' : 'Apiary')
const timeOfDay = (at: number): string => new Date(at).toTimeString().slice(0, 5)

/** The only way an offer changes state. Pure: compare-and-set on the expected state. */
export function transition(offer: Offer, event: OfferEvent, now: number): Transition {
  const keep = (reply?: string): Transition => ({ offer, effect: 'none', ...(reply === undefined ? {} : { reply }) })
  switch (event.kind) {
    case 'answer': {
      if (!OPEN.includes(offer.state)) {
        const first = offer.answers[0]
        return keep(first === undefined ? `This offer is already ${offer.state}.` : `Already ${offer.state} in ${via(first.via)} at ${timeOfDay(first.at)}.`)
      }
      const answers = [...offer.answers, { at: now, via: event.via, answer: event.answer }]
      const a = event.answer
      if (a.kind === 'no') return { offer: { ...offer, answers, state: 'declined' }, effect: 'none' }
      if (a.kind === 'edit') return { offer: { ...offer, answers, state: 'edited' }, effect: 'toRegent' }
      const index = a.kind === 'yes' ? 0 : a.index
      if (index >= offer.choices.length) return keep(`Reply 1${offer.choices.length > 1 ? `-${String(offer.choices.length)}` : ''}, no, or what to do instead.`)
      return { offer: { ...offer, answers, state: 'approved', chosen: index }, effect: 'execute' }
    }
    case 'delegated':
      return offer.state === 'approved' ? { offer: { ...offer, state: 'delegated' }, effect: 'none' } : keep()
    case 'report':
      return LIVE.includes(offer.state) || offer.state === 'reported'
        ? { offer: { ...offer, state: 'reported', reports: [...offer.reports, { at: now, text: event.text }] }, effect: 'none' }
        : keep()
    case 'expire':
      return OPEN.includes(offer.state) && now >= offer.expiresAt ? { offer: { ...offer, state: 'expired' }, effect: 'none' } : keep()
    case 'withdraw':
      return LIVE.includes(offer.state) ? { offer: { ...offer, state: 'withdrawn' }, effect: 'none' } : keep()
    case 'supersede':
      return offer.state === 'approved' || offer.state === 'offered' || offer.state === 'delegated'
        ? { offer: { ...offer, state: 'superseded', reports: [...offer.reports, { at: now, text: event.why }] }, effect: 'none' }
        : keep()
  }
}

export type Applied = { found: false; effect: 'none'; reply: string } | (Transition & { found: true })

/** The one owner of offers in memory. Callers persist through `ProactiveStore` after `apply`. */
export class OfferBook {
  private readonly byId = new Map<string, Offer>()
  constructor(offers: readonly Offer[]) { for (const o of offers) this.byId.set(o.id, o) }
  all(): Offer[] { return [...this.byId.values()] }
  get(id: string): Offer | null { return this.byId.get(id) ?? null }
  add(offer: Offer): void {
    if (this.byId.has(offer.id)) throw new Error(`Offer already exists: ${offer.id}`)
    this.byId.set(offer.id, offer)
  }
  apply(id: string, event: OfferEvent, now: number): Applied {
    const offer = this.byId.get(id)
    if (offer === undefined) return { found: false, effect: 'none', reply: `There is no offer ${id}.` }
    const t = transition(offer, event, now)
    this.byId.set(id, t.offer)
    return { ...t, found: true }
  }
  markAutonomous(id: string): boolean {
    const o = this.byId.get(id)
    if (o === undefined || o.autonomous) return false
    this.byId.set(id, { ...o, autonomous: true })
    return true
  }
  remove(id: string): void { this.byId.delete(id) }
  clear(): void { this.byId.clear() }
}
