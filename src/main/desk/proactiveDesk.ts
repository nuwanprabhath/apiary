import type { Offer } from '@shared/domain/proactive'
import { briefText, offerText, parseAnswer, type Brief, type SlackTextOptions } from '../proactive/slackFormat'
import type { SlackBridge } from '../slack/slackBridge'
import type { DeskParts, DeskPiece, ProactiveDeskControl } from './deskPiece'

/** Apiary asking, not answering what the owner wrote: it ticks no receipt. */
const ASKING_NOT_ANSWERING = { answers: false }

/** One offer as a top-level message, remembered by its ts so a reply in its thread answers it. */
export async function postOffer(bridge: SlackBridge, control: ProactiveDeskControl, offer: Offer, opts: SlackTextOptions): Promise<void> {
  const ts = await bridge.post(null, offerText(offer, opts), ASKING_NOT_ANSWERING)
  control.recordPost(offer.id, bridge.status().channel?.id ?? '', ts)
}

/** The brief as one top-level message, then each offer as a reply under it. */
export async function postBrief(bridge: SlackBridge, control: ProactiveDeskControl, brief: Brief, opts: SlackTextOptions): Promise<void> {
  const head = await bridge.post(null, briefText(brief, opts), ASKING_NOT_ANSWERING)
  const channel = bridge.status().channel?.id ?? ''
  for (const offer of brief.offers) {
    const ts = await bridge.post(head, offerText(offer, opts), ASKING_NOT_ANSWERING)
    control.recordPost(offer.id, channel, ts)
  }
}

/** A reply in an offer's thread answers that offer; the handler runs after approvals and before Regent's piece. */
export const proactiveDesk: DeskPiece = ({ bridge, proactive }: DeskParts) => {
  if (proactive === null) return () => undefined
  return bridge.handle(30, async (m) => {
    if (m.kind !== 'reply') return false
    const offer = proactive.offerByThread(m.thread)
    if (offer === null) return false
    const answer = parseAnswer(m.text, offer.choices.length)
    if (answer === null) return false
    const reply = proactive.answer(offer.id, answer)
    if (reply === null) await bridge.actioned(m.thread, m.ts)
    else await bridge.post(m.thread, reply, { answers: true })
    return true
  })
}
