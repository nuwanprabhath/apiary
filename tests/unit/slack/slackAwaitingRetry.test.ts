import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SlackApiError, type SlackApi } from '../../../src/main/slack/slackApi'
import { SlackBridge, type SlackHandler, type SlackInbound } from '../../../src/main/slack/slackBridge'
import { SlackFiles } from '../../../src/main/slack/slackFiles'
import { SlackStore } from '../../../src/main/slack/slackStore'
import { fakeSlack, type FakeFile, type FakeSlack } from '../../fixtures/fakeSlack'
import { memoryCipher } from '../../fixtures/memoryCipher'

const MINUTE = 60_000
const tick = async (ms: number): Promise<void> => { await vi.advanceTimersByTimeAsync(ms) }

/** A machine whose Slack holds a message the owner sent while it was off, asked about and not yet answered. */
async function staleWorld(files: FakeFile[] = [], over: (slack: FakeSlack) => Partial<SlackApi> = () => ({})) {
  const slack = fakeSlack({ now: Date.now })
  const api: SlackApi = { ...slack, ...over(slack) }
  const home = mkdtempSync(join(tmpdir(), 'apiary-slackawait-'))
  const store = new SlackStore(join(home, 'slack.json'), memoryCipher())
  const seen: SlackInbound[] = []
  const record: SlackHandler = (m) => { seen.push(m); return true }
  const boot = async (handler = record) => {
    const bridge = new SlackBridge({ store, api, now: Date.now, files: new SlackFiles({ dir: join(home, 'files'), api, now: Date.now }) })
    if (!store.state.enabled) await bridge.configure({ token: 'xoxb-test-token', channel: 'work', ownerId: slack.owner, enabled: true })
    bridge.handle(10, handler)
    const stop = bridge.start()
    await tick(1)
    return { bridge, stop }
  }
  const before = await boot()
  await before.stop()
  const ts = slack.ownerSays('old request', { files })
  await tick(20 * MINUTE)
  return { slack, store, seen, record, boot, ts, ...(await boot()) }
}

const texts = (seen: SlackInbound[]): string[] => seen.map((m) => m.text)

describe('the answer to "Still want it?"', () => {
  beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(new Date('2026-11-19T10:00:00Z')) })
  afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks() })

  it('a yes whose first try fails is carried out once, without a restart, and not again', async () => {
    const w = await staleWorld()
    vi.spyOn(w.bridge.tasks, 'open').mockImplementationOnce(() => { throw new SlackApiError('network') })
    w.slack.ownerSays('yes', { thread: w.ts })
    await tick(3 * MINUTE)
    expect(texts(w.seen)).toEqual(['old request'])
    expect(w.store.state.awaiting).toEqual([])

    await w.stop()
    await w.boot()
    await tick(MINUTE)
    expect(texts(w.seen)).toEqual(['old request'])
  })

  it('a no whose "Dropped." did not reach Slack is tried again', async () => {
    const w = await staleWorld()
    w.slack.failNext('post', 'network')
    w.slack.ownerSays('no', { thread: w.ts })
    await tick(3 * MINUTE)
    expect(w.slack.posts().at(-1)?.text).toBe('Dropped.')
    expect(w.store.state.awaiting).toEqual([])
    expect(w.seen).toEqual([])
  })

  it('a yes a handler has taken is not run again when quit leaves the handler behind', async () => {
    const w = await staleWorld()
    await w.stop()
    const first = await w.boot(() => new Promise<boolean>(() => {}))
    const taken = vi.fn(() => new Promise<boolean>(() => {}))
    first.bridge.handle(1, taken)
    w.slack.ownerSays('yes', { thread: w.ts })
    await tick(MINUTE)
    expect(taken).toHaveBeenCalledTimes(1)

    // Quit gives up on the stop, which waits for the handler; the next start reads the same state.
    void first.stop()
    await w.boot()
    await tick(MINUTE)
    expect(w.seen).toEqual([])
  })

  it('a yes cut off by a stop before any handler saw it is carried out at the next start, as the task alone', async () => {
    let hang = true
    let cutOff: ((e: Error) => void) | null = null
    const w = await staleWorld([{ name: 'a.txt', mimetype: 'text/plain', bytes: 'hello' }], (slack) => ({
      download: (url, max) => (hang ? new Promise((_resolve, reject) => { cutOff = reject }) : slack.download(url, max)),
      close: () => { cutOff?.(new SlackApiError('stopped')) },
    }))
    w.slack.ownerSays('yes', { thread: w.ts })
    await tick(MINUTE)
    await w.stop()
    expect(w.seen).toEqual([])

    hang = false
    await w.boot()
    await tick(MINUTE)
    expect(w.seen.map((m) => [m.kind, m.text])).toEqual([['task', 'old request']])
  })
})
