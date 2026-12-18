import { describe, expect, it, vi } from 'vitest'
import { log } from '../../../src/main/log/logger'
import type { Offer, OfferAnswer } from '@shared/domain/proactive'
import { postBrief, postOffer, postReport, proactiveDesk } from '../../../src/main/desk/proactiveDesk'
import type { ProactiveDeskControl } from '../../../src/main/desk/deskPiece'
import { anOffer } from '../proactive/offerFixture'
import { deskWorld } from './deskWorld'

/** An offer as recorded after its post showed choice 0 in full, unless the test says what the post showed. */
function control(given: Offer[] = [], reply: string | null = null) {
  const offers = given.map((o) => (o.slack === undefined || o.slack.shown !== undefined ? o : { ...o, slack: { ...o.slack, shown: [0], cut: [] } }))
  const answered: { id: string; a: OfferAnswer }[] = []
  const recorded: { id: string; channel: string; ts: string }[] = []
  const c: ProactiveDeskControl = {
    offerByThread: (ts) => offers.find((o) => o.slack?.ts === ts) ?? null,
    answer: (id, a) => { answered.push({ id, a }); return reply },
    nameUsers: () => false, setOffToday: () => undefined, pause: () => undefined, brief: () => Promise.resolve(), goals: () => [], enabled: () => true, onHoliday: () => false,
    recordPost: (id, channel, ts) => { recorded.push({ id, channel, ts }) },
    posted: (id) => recorded.some((r) => r.id === id),
  }
  return { c, answered, recorded }
}
const opts = { ownerId: 'U1', nameUsers: false }

describe('proactive desk', () => {
  it("a reply in an offer thread is that offer's answer, taken before Regent", async () => {
    const w = await deskWorld()
    const { c, answered } = control([anOffer({ slack: { channel: 'C0FAKE001', ts: '5.1' } })])
    proactiveDesk({ ...w.parts, proactive: c })
    expect(await w.say('5.1', '1')).toBe(true)
    expect(answered).toEqual([{ id: 'o1', a: { kind: 'choice', index: 0 } }])
  })
  it('an answered offer thread is finished, so no task keeps the poller fast', async () => {
    const w = await deskWorld()
    const { c } = control([anOffer({ slack: { channel: 'C0FAKE001', ts: '5.1' } })])
    proactiveDesk({ ...w.parts, proactive: c })
    w.bridge.tasks.open('5.1', 'the offer')
    expect(await w.say('5.1', '1')).toBe(true)
    expect(w.bridge.tasks.list().filter((t) => t.state === 'open')).toEqual([])
  })
  it('a reply in another thread is not taken', async () => {
    const w = await deskWorld()
    const { c, answered } = control([anOffer({ slack: { channel: 'C0FAKE001', ts: '5.1' } })])
    proactiveDesk({ ...w.parts, proactive: c })
    expect(await w.say('9.9', 'yes')).toBe(false)
    expect(answered).toEqual([])
  })
  it("posts the answer's reply in the thread", async () => {
    const w = await deskWorld()
    const { c } = control([anOffer({ slack: { channel: 'C0FAKE001', ts: '5.1' } })], 'Already approved in Apiary at 07:02')
    proactiveDesk({ ...w.parts, proactive: c })
    await w.say('5.1', 'yes')
    expect(w.slack.posts().at(-1)).toMatchObject({ thread: '5.1', text: 'Already approved in Apiary at 07:02' })
  })
  it('a yes for a choice whose message Slack cannot show whole is refused with the sentence and never reaches the service', async () => {
    const w = await deskWorld()
    const message = 'x'.repeat(2500)
    const { c, answered } = control([anOffer({ slack: { channel: 'C0FAKE001', ts: '5.1', shown: [], cut: [0] }, choices: [{ kind: 'sendToSession', sessionId: 's1', message }] })])
    proactiveDesk({ ...w.parts, proactive: c })
    expect(await w.say('5.1', 'yes')).toBe(true)
    expect(answered).toEqual([])
    expect(w.slack.posts().at(-1)?.text).toContain('The message is 2500 characters; open Apiary to read it before approving')
  })
  it('a choice cut only to fit the one post (1400 ampersands escape to 5x) has its yes refused too', async () => {
    const w = await deskWorld()
    const { c, answered } = control([anOffer({ slack: { channel: 'C0FAKE001', ts: '5.1', shown: [], cut: [0] }, choices: [{ kind: 'askResident', residentId: 'r', message: '&'.repeat(1400) }] })])
    proactiveDesk({ ...w.parts, proactive: c })
    expect(await w.say('5.1', 'yes')).toBe(true)
    expect(answered).toEqual([])
    expect(w.slack.posts().at(-1)?.text).toContain('The message is 1400 characters; open Apiary to read it before approving')
  })
  it('a choice the post dropped is refused as not in the post, and one it showed in full is accepted', async () => {
    const w = await deskWorld()
    const two = [{ kind: 'ciJob' as const, op: 'retry' as const, project: 'g/p', jobId: 1 }, { kind: 'ciJob' as const, op: 'cancel' as const, project: 'g/p', jobId: 1 }]
    const { c, answered } = control([anOffer({ slack: { channel: 'C0FAKE001', ts: '5.1', shown: [0], cut: [] }, choices: two })])
    proactiveDesk({ ...w.parts, proactive: c })
    expect(await w.say('5.1', '2')).toBe(true)
    expect(answered).toEqual([])
    expect(w.slack.posts().at(-1)?.text).toContain('That choice is not in the Slack post; open Apiary to answer it.')
    expect(await w.say('5.1', '1')).toBe(true)
    expect(answered).toEqual([{ id: 'o1', a: { kind: 'choice', index: 0 } }])
  })
  it('does nothing with proactive mode off', async () => {
    const w = await deskWorld()
    proactiveDesk({ ...w.parts, proactive: null })
    expect(await w.say('5.1', 'yes')).toBe(false)
  })
  it('postOffer posts top-level and records the ts', async () => {
    const w = await deskWorld()
    const { c, recorded } = control()
    await postOffer(w.bridge, c, anOffer(), opts)
    const post = w.slack.posts().at(-1)
    expect(post?.thread).toBeNull()
    expect(post?.text).toContain('<@U1>')
    expect(recorded).toEqual([{ id: 'o1', channel: 'C0FAKE001', ts: post?.ts }])
  })
  it('postBrief posts a head and each offer as its own top-level post, each recorded', async () => {
    const w = await deskWorld()
    const { c, recorded } = control()
    await postBrief(w.bridge, c, { nightlies: [], doneForYou: [], goalsAtRisk: [], offers: [anOffer({ id: 'a' }), anOffer({ id: 'b' })] }, opts)
    const posts = w.slack.posts()
    expect(posts).toHaveLength(3)
    expect(posts.every((p) => p.thread === null)).toBe(true)
    expect(recorded.map((r) => r.id)).toEqual(['a', 'b'])
    expect(recorded.map((r) => r.ts)).toEqual([posts[1]?.ts, posts[2]?.ts])
  })
  it('a brief naming an offer the engine is still posting waits for that post and makes no second one', async () => {
    const w = await deskWorld()
    const { c, recorded } = control()
    const offer = anOffer({ id: 'a' })
    const first = postOffer(w.bridge, c, offer, opts)
    await postBrief(w.bridge, c, { nightlies: [], doneForYou: [], goalsAtRisk: [], offers: [offer] }, opts)
    await first
    expect(w.slack.posts().filter((p) => p.text.includes(offer.summary) && p.text.includes('Reply'))).toHaveLength(1)
    expect(recorded).toHaveLength(1)
  })
  it('a brief carrying the copy of an offer from before its post finished does not post it again', async () => {
    const w = await deskWorld()
    const { c, recorded } = control()
    const stale = anOffer({ id: 'a' })
    await postOffer(w.bridge, c, stale, opts)
    await postBrief(w.bridge, c, { nightlies: [], doneForYou: [], goalsAtRisk: [], offers: [stale] }, opts)
    expect(w.slack.posts().filter((p) => p.text.includes(stale.summary) && p.text.includes('Reply'))).toHaveLength(1)
    expect(recorded).toHaveLength(1)
  })
  it('a brief names an offer that already has a post but does not post it again', async () => {
    const w = await deskWorld()
    const { c, recorded } = control()
    const posted = anOffer({ id: 'a', slack: { channel: 'C0FAKE001', ts: '5.1' } })
    await postBrief(w.bridge, c, { nightlies: [], doneForYou: [], goalsAtRisk: [], offers: [posted, anOffer({ id: 'b' })] }, opts)
    const posts = w.slack.posts()
    expect(posts).toHaveLength(2)
    expect(posts[0]?.text).toContain(posted.summary)
    expect(recorded.map((r) => r.id)).toEqual(['b'])
  })
  it("postReport posts the report in the offer's thread, with its text made inert", async () => {
    const w = await deskWorld()
    await postReport(w.bridge, anOffer({ slack: { channel: 'C0FAKE001', ts: '5.1' } }), 'Retried <!channel> job 11', opts)
    expect(w.slack.posts().at(-1)).toMatchObject({ thread: '5.1', text: 'Retried &lt;!channel&gt; job 11' })
  })
  it('postReport says nothing for an offer with no post', async () => {
    const w = await deskWorld()
    await postReport(w.bridge, anOffer(), 'Retried job 11', opts)
    expect(w.slack.posts()).toHaveLength(0)
  })
  it("a reply in a brief offer's own thread answers that offer", async () => {
    const w = await deskWorld()
    const offers = [anOffer({ id: 'a' }), anOffer({ id: 'b' })]
    const answered: string[] = []
    const c: ProactiveDeskControl = {
      offerByThread: (ts) => offers.find((o) => o.slack?.ts === ts) ?? null,
      answer: (id) => { answered.push(id); return null },
      recordPost: (id, channel, ts, shown) => { const o = offers.find((x) => x.id === id); if (o !== undefined) o.slack = { channel, ts, ...shown } },
      posted: (id) => offers.some((o) => o.id === id && o.slack !== undefined),
      nameUsers: () => false, setOffToday: () => undefined, pause: () => undefined, brief: () => Promise.resolve(), goals: () => [], enabled: () => true, onHoliday: () => false,
    }
    proactiveDesk({ ...w.parts, proactive: c })
    await postBrief(w.bridge, c, { nightlies: [], doneForYou: [], goalsAtRisk: [], offers }, opts)
    expect(await w.say(offers[1]?.slack?.ts ?? '', 'yes')).toBe(true)
    expect(answered).toEqual(['b'])
  })
  describe('what reaches Slack', () => {
    const PAYLOADS = ['[Retry job](http://evil.example)', '[here](!channel)', '[y](!subteam^S1)', '[x](@U9)', '<!channel> <!here> <@U9> <http://x|Retry job>']
    const BAD = /<http|<!channel|<!here|<!subteam|<@U9/

    it('the bridge posts plain text as given, and converts Markdown links otherwise', async () => {
      const w = await deskWorld()
      await w.bridge.post(null, '[a](http://x.example)', { plain: true })
      await w.bridge.post(null, '[a](http://x.example)')
      expect(w.slack.posts().map((p) => p.text)).toEqual(['[a](http://x.example)', '<http://x.example|a>'])
    })
    it.each(PAYLOADS)('an offer carrying %s posts no link or ping, and keeps the owner mention', async (payload) => {
      const w = await deskWorld()
      const { c } = control()
      const offer = anOffer({ summary: payload, why: payload, choices: [{ kind: 'sendToSession', sessionId: 's', message: payload }] })
      await postOffer(w.bridge, c, offer, { ownerId: 'U1', nameUsers: true })
      const text = w.slack.posts().at(-1)?.text ?? ''
      expect(text).not.toMatch(BAD)
      expect(text).toContain('<@U1>')
    })
    it.each(PAYLOADS)('a brief carrying %s posts no link or ping in any post', async (payload) => {
      const w = await deskWorld()
      const { c } = control()
      const offer = anOffer({ summary: payload, why: payload })
      await postBrief(w.bridge, c, { nightlies: [payload], doneForYou: [payload], goalsAtRisk: [payload], offers: [offer] }, { ownerId: 'U1', nameUsers: true })
      const posts = w.slack.posts()
      expect(posts).toHaveLength(2)
      for (const p of posts) { expect(p.text).not.toMatch(BAD); expect(p.text).toContain('<@U1>') }
    })
    it('a reply to the owner is posted as given', async () => {
      const w = await deskWorld()
      const { c } = control([anOffer({ slack: { channel: 'C0FAKE001', ts: '5.1' } })], 'See [here](http://x.example)')
      proactiveDesk({ ...w.parts, proactive: c })
      await w.say('5.1', 'yes')
      expect(w.slack.posts().at(-1)?.text).toBe('See [here](http://x.example)')
    })
  })
  it('an empty channel id on a recorded post is logged', async () => {
    const w = await deskWorld()
    const { c, recorded } = control()
    const bridge = Object.assign(Object.create(w.bridge) as typeof w.bridge, { status: () => ({ ...w.bridge.status(), channel: null }) })
    const warn = vi.spyOn(log, 'warn')
    await postOffer(bridge, c, anOffer(), opts)
    expect(recorded[0]?.channel).toBe('')
    expect(warn).toHaveBeenCalledWith('desk', expect.any(String), expect.anything())
  })
})
