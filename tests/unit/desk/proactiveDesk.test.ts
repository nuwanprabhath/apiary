import { describe, expect, it } from 'vitest'
import type { Offer, OfferAnswer } from '@shared/domain/proactive'
import { postBrief, postOffer, proactiveDesk } from '../../../src/main/desk/proactiveDesk'
import type { ProactiveDeskControl } from '../../../src/main/desk/deskPiece'
import { anOffer } from '../proactive/offerFixture'
import { deskWorld } from './deskWorld'

function control(offers: Offer[] = [], reply: string | null = null) {
  const answered: { id: string; a: OfferAnswer }[] = []
  const recorded: { id: string; channel: string; ts: string }[] = []
  const c: ProactiveDeskControl = {
    offerByThread: (ts) => offers.find((o) => o.slack?.ts === ts) ?? null,
    answer: (id, a) => { answered.push({ id, a }); return reply },
    setOffToday: () => undefined, pause: () => undefined, brief: () => Promise.resolve(), goals: () => [],
    recordPost: (id, channel, ts) => { recorded.push({ id, channel, ts }) },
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
  it('postBrief posts one message, then one thread reply per offer, each recorded', async () => {
    const w = await deskWorld()
    const { c, recorded } = control()
    await postBrief(w.bridge, c, { nightlies: [], doneForYou: [], goalsAtRisk: [], offers: [anOffer({ id: 'a' }), anOffer({ id: 'b' })] }, opts)
    const posts = w.slack.posts()
    expect(posts.filter((p) => p.thread === null)).toHaveLength(1)
    const head = posts.find((p) => p.thread === null)
    expect(posts.filter((p) => p.thread === head?.ts)).toHaveLength(2)
    expect(recorded.map((r) => r.id)).toEqual(['a', 'b'])
  })
})
