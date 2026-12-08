import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SlackBridge, type SlackInbound } from '../../../src/main/slack/slackBridge'
import { SlackStore } from '../../../src/main/slack/slackStore'
import { fakeSlack } from '../../fixtures/fakeSlack'
import { memoryCipher } from '../../fixtures/memoryCipher'

const DAY = 24 * 60 * 60_000
let stops: (() => Promise<void>)[] = []
const tick = async (ms: number): Promise<void> => { await vi.advanceTimersByTimeAsync(ms) }

/** A bridge started over a channel that already holds what `before` wrote, with one recording handler. */
async function world(before: (slack: ReturnType<typeof fakeSlack>) => void = () => {}) {
  const slack = fakeSlack({ now: Date.now })
  before(slack)
  const store = new SlackStore(join(mkdtempSync(join(tmpdir(), 'apiary-slackuntracked-')), 'slack.json'), memoryCipher())
  const bridge = new SlackBridge({ store, api: slack, now: Date.now })
  await bridge.configure({ token: 'xoxb-test-token', channel: 'work', ownerId: slack.owner, enabled: true })
  const seen: SlackInbound[] = []
  bridge.handle(10, (m) => { seen.push(m); return Promise.resolve(true) })
  stops.push(bridge.start())
  await tick(1)
  const bot = (await slack.authTest()).userId
  return { slack, bridge, seen, bot }
}

describe('Slack replies in a thread with no task', () => {
  beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(new Date('2026-12-09T08:00:00Z')); stops = [] })
  afterEach(async () => { for (const stop of stops) await stop(); vi.useRealTimers() })

  it("the owner's reply in their own thread from weeks ago gets eyes and reaches the handler, as the Riemann thread's did not", async () => {
    let parent = ''
    const w = await world((s) => { parent = s.ownerSays('What happened with the Riemann export?', { agoMs: 11 * DAY }) })
    await tick(10_000)
    const reply = w.slack.ownerSays('have you noticed the message above to clear disk space?', { thread: parent })
    await tick(15_000)
    expect(w.seen.map((m) => ({ ts: m.ts, thread: m.thread, kind: m.kind }))).toEqual([{ ts: reply, thread: parent, kind: 'reply' }])
    expect(w.slack.reactions()).toEqual([{ ts: reply, name: 'eyes' }])
    expect(w.bridge.tasks.get(parent)?.text).toBe('What happened with the Riemann export?')
  })

  it('a reply naming the bot is taken in a thread someone else started; one that does not name it is not', async () => {
    let parent = ''
    const w = await world((s) => { parent = s.otherSays('deploy notes') })
    await tick(10_000)
    w.slack.ownerSays('noted, thanks', { thread: parent })
    await tick(15_000)
    expect(w.seen).toEqual([])
    const tagged = w.slack.ownerSays(`<@${w.bot}> have you seen this?`, { thread: parent })
    await tick(15_000)
    expect(w.seen.map((m) => m.ts)).toEqual([tagged])
  })

  it('takes each reply once, and nothing written before the bridge last looked, nor anyone but the owner', async () => {
    let parent = ''
    const w = await world((s) => {
      parent = s.ownerSays('an old task', { agoMs: 20 * DAY })
      s.ownerSays('a reply from long before this update', { thread: parent, agoMs: 2 * 60 * 60_000 })
    })
    await tick(10_000)
    w.slack.otherSays('a colleague chimes in', { thread: parent })
    await tick(15_000)
    expect(w.seen).toEqual([])
    const reply = w.slack.ownerSays('and now me', { thread: parent })
    await tick(15_000)
    await tick(60_000)
    expect(w.seen.map((m) => m.ts)).toEqual([reply])
  })
})
