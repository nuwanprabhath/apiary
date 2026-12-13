import type { Offer, OfferAction } from '@shared/domain/proactive'
import { log } from '../log/logger'
import { briefText, cutChoice, offerText, parseAnswer, plainForSlack, type Brief, type SlackTextOptions } from '../proactive/slackFormat'
import type { SlackBridge } from '../slack/slackBridge'
import type { DeskParts, DeskPiece, ProactiveDeskControl } from './deskPiece'

/** Apiary asking, not answering what the owner wrote: it ticks no receipt. The text is final Slack text, never Markdown-converted. */
const ASKING_NOT_ANSWERING = { answers: false, plain: true }

/** One offer as a top-level message, remembered by its ts so a reply in its thread answers it. */
export function postOffer(bridge: SlackBridge, control: ProactiveDeskControl, offer: Offer, opts: SlackTextOptions): Promise<void> {
  if (offer.slack !== undefined) return Promise.resolve()
  const running = postsInFlight.get(offer.id)
  if (running !== undefined) return running
  const posting = (async (): Promise<void> => {
    const ts = await bridge.post(null, offerText(offer, opts), ASKING_NOT_ANSWERING)
    const channel = bridge.status().channel?.id ?? ''
    if (channel === '') log.warn('desk', 'an offer was posted with no channel id to record', { offer: offer.id })
    control.recordPost(offer.id, channel, ts)
  })().finally(() => { postsInFlight.delete(offer.id) })
  postsInFlight.set(offer.id, posting)
  return posting
}

/** The offers being posted now, so a brief naming one the engine is still posting waits for that post instead of making a second. Cleared when the post ends. */
const postsInFlight = new Map<string, Promise<void>>()

/**
 * The brief as a top-level message that names the offers, then each offer that has no post yet as a top-level
 * post of its own: a thread is one level deep, so an offer under the brief could never be answered in its own
 * thread, and an offer already posted keeps its one post.
 */
export async function postBrief(bridge: SlackBridge, control: ProactiveDeskControl, brief: Brief, opts: SlackTextOptions): Promise<void> {
  await bridge.post(null, briefText(brief, opts), ASKING_NOT_ANSWERING)
  for (const offer of brief.offers) await postOffer(bridge, control, offer, opts)
}

/** What came of an offer, in the thread of its post. The text is untrusted (a job's output can reach it), so it is made inert. */
export async function postReport(bridge: SlackBridge, offer: Offer, text: string, opts: SlackTextOptions): Promise<void> {
  if (offer.slack === undefined) return
  await bridge.post(offer.slack.ts, plainForSlack(text, opts.nameUsers), ASKING_NOT_ANSWERING)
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
    const index = answer.kind === 'yes' ? 0 : answer.kind === 'choice' ? answer.index : -1
    const textOpts = { ownerId: bridge.status().ownerId ?? '', nameUsers: proactive.nameUsers(), ...(proactive.describe === undefined ? {} : { describe: (a: OfferAction) => proactive.describe?.(a) ?? { resolved: false, name: '', detail: '' } }) }
    const cut = index < 0 ? null : cutChoice(offer, index, textOpts)
    const reply = cut ?? proactive.answer(offer.id, answer)
    if (reply === null) await bridge.actioned(m.thread, m.ts)
    else await bridge.post(m.thread, reply, { answers: true, plain: true })
    // The reply opened a task for this thread; an answered offer is done, so the poller can slow down again.
    await bridge.finish(m.thread)
    return true
  })
}
