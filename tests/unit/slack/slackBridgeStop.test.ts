import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { log } from '../../../src/main/log/logger'
import { SlackApiError, createSlackApi, type SlackApi } from '../../../src/main/slack/slackApi'
import { SlackBridge, type SlackInbound } from '../../../src/main/slack/slackBridge'
import { SlackFiles } from '../../../src/main/slack/slackFiles'
import { SlackStore } from '../../../src/main/slack/slackStore'
import { fakeSlack, type FakeSlack } from '../../fixtures/fakeSlack'
import { hangingFetch } from '../../fixtures/hangingFetch'
import { memoryCipher } from '../../fixtures/memoryCipher'

const dir = (): string => mkdtempSync(join(tmpdir(), 'apiary-slackstop-'))

async function configured(slack: FakeSlack, store = new SlackStore(join(dir(), 'slack.json'), memoryCipher())): Promise<SlackStore> {
  const setUp = new SlackBridge({ store, api: slack, now: Date.now })
  await setUp.configure({ token: 'xoxb-test-token', channel: 'work', ownerId: slack.owner, enabled: true })
  return store
}

/** Whether `stop` has finished once every due timer and promise has run. */
async function finishes(stop: () => Promise<void>): Promise<boolean> {
  let done = false
  void stop().then(() => { done = true })
  await vi.advanceTimersByTimeAsync(1)
  return done
}

describe('stopping the bridge', () => {
  beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(new Date('2026-11-19T10:00:00Z')) })
  afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks() })

  it('does not wait for a request Slack never answers, and logs no failure for it', async () => {
    const warn = vi.spyOn(log, 'warn')
    const slack = fakeSlack({ now: Date.now })
    const hanging = hangingFetch()
    const api = createSlackApi({ fetch: hanging.fetch, baseUrl: 'https://slack.test/api', token: async () => 'xoxb-test-token' })
    const bridge = new SlackBridge({ store: await configured(slack), api, now: Date.now })
    const stop = bridge.start()
    await vi.advanceTimersByTimeAsync(1)
    expect(hanging.urls).not.toHaveLength(0)

    expect(await finishes(stop)).toBe(true)
    expect(warn).not.toHaveBeenCalled()
  })

  it('a file cut off by the stop is read again at the next start, not handed on as failed', async () => {
    const warn = vi.spyOn(log, 'warn')
    const slack = fakeSlack({ now: Date.now })
    let cutOff: ((e: Error) => void) | null = null
    let hang = true
    const api: SlackApi = {
      ...slack,
      download: (url, max) => (hang ? new Promise((_resolve, reject) => { cutOff = reject }) : slack.download(url, max)),
      close: () => { cutOff?.(new SlackApiError('stopped')) },
    }
    const home = dir()
    const store = await configured(slack, new SlackStore(join(home, 'slack.json'), memoryCipher()))
    const seen: SlackInbound[] = []
    const boot = async (): Promise<() => Promise<void>> => {
      const bridge = new SlackBridge({ store, api, now: Date.now, files: new SlackFiles({ dir: join(home, 'files'), api, now: Date.now }) })
      bridge.handle(10, (m) => { seen.push(m); return true })
      const stop = bridge.start()
      await vi.advanceTimersByTimeAsync(1)
      return stop
    }
    const first = await boot()
    slack.ownerSays('look at this', { files: [{ name: 'a.txt', mimetype: 'text/plain', bytes: 'hello' }] })
    await vi.advanceTimersByTimeAsync(10_000)
    expect(await finishes(first)).toBe(true)
    expect(seen).toEqual([])
    expect(warn).not.toHaveBeenCalled()

    hang = false
    const second = await boot()
    await vi.advanceTimersByTimeAsync(10_000)
    expect(seen.map((m) => [m.text, m.files[0]?.problem])).toEqual([['look at this', null]])
    await second()
  })
})
