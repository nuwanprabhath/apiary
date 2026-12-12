import { describe, expect, it, vi } from 'vitest'
import { log } from '../../../src/main/log/logger'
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
    nameUsers: () => false, setOffToday: () => undefined, pause: () => undefined, brief: () => Promise.resolve(), goals: () => [],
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
  it("a reply in a brief offer's own thread answers that offer", async () => {
    const w = await deskWorld()
    const offers = [anOffer({ id: 'a' }), anOffer({ id: 'b' })]
    const answered: string[] = []
    const c: ProactiveDeskControl = {
      offerByThread: (ts) => offers.find((o) => o.slack?.ts === ts) ?? null,
      answer: (id) => { answered.push(id); return null },
      recordPost: (id, channel, ts) => { const o = offers.find((x) => x.id === id); if (o !== undefined) o.slack = { channel, ts } },
      nameUsers: () => false, setOffToday: () => undefined, pause: () => undefined, brief: () => Promise.resolve(), goals: () => [],
    }
    proactiveDesk({ ...w.parts, proactive: c })
    await postBrief(w.bridge, c, { nightlies: [], doneForYou: [], goalsAtRisk: [], offers }, opts)
    expect(await w.say(offers[1]?.slack?.ts ?? '', 'yes')).toBe(true)
    expect(answered).toEqual(['b'])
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
