import type { Offer } from '@shared/domain/proactive'
import { log } from '../log/logger'
import { briefText, offerText, parseAnswer, type Brief, type SlackTextOptions } from '../proactive/slackFormat'
import type { SlackBridge } from '../slack/slackBridge'
import type { DeskParts, DeskPiece, ProactiveDeskControl } from './deskPiece'

/** Apiary asking, not answering what the owner wrote: it ticks no receipt. The text is final Slack text, never Markdown-converted. */
const ASKING_NOT_ANSWERING = { answers: false, plain: true }

/** One offer as a top-level message, remembered by its ts so a reply in its thread answers it. */
export async function postOffer(bridge: SlackBridge, control: ProactiveDeskControl, offer: Offer, opts: SlackTextOptions): Promise<void> {
  const ts = await bridge.post(null, offerText(offer, opts), ASKING_NOT_ANSWERING)
  const channel = bridge.status().channel?.id ?? ''
  if (channel === '') log.warn('desk', 'an offer was posted with no channel id to record', { offer: offer.id })
  control.recordPost(offer.id, channel, ts)
}

/**
 * The brief as a top-level message that lists the offers, then each offer as a top-level post of its own:
 * a thread is one level deep, so an offer under the brief could never be answered in its own thread.
 */
export async function postBrief(bridge: SlackBridge, control: ProactiveDeskControl, brief: Brief, opts: SlackTextOptions): Promise<void> {
  await bridge.post(null, briefText(brief, opts), ASKING_NOT_ANSWERING)
  for (const offer of brief.offers) await postOffer(bridge, control, offer, opts)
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
    else await bridge.post(m.thread, reply, { answers: true, plain: true })
    // The reply opened a task for this thread; an answered offer is done, so the poller can slow down again.
    await bridge.finish(m.thread)
    return true
  })
}
