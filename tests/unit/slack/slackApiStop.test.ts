import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createSlackApi } from '../../../src/main/slack/slackApi'
import { hangingFetch } from '../../fixtures/hangingFetch'

const api = (f: typeof fetch) => createSlackApi({ fetch: f, baseUrl: 'https://slack.test/api', token: async () => 'xoxb-secret-1' })
/** What `work` has come to so far: its error, 'done', or 'waiting'. */
function watch(work: Promise<unknown>): () => unknown {
  let outcome: unknown = 'waiting'
  work.then(() => { outcome = 'done' }, (e: unknown) => { outcome = e })
  return () => outcome
}

describe('a Slack request that is never answered', () => {
  beforeEach(() => { vi.useFakeTimers() })
  afterEach(() => { vi.useRealTimers() })

  it('gives up after its time limit', async () => {
    const outcome = watch(api(hangingFetch().fetch).history('C1', 1))
    await vi.advanceTimersByTimeAsync(29_000)
    expect(outcome()).toBe('waiting')
    await vi.advanceTimersByTimeAsync(2_000)
    expect(outcome()).toMatchObject({ code: 'network' })
  })

  it('a file download gives up too, later', async () => {
    const outcome = watch(api(hangingFetch().fetch).download('https://files.slack.com/a', 10))
    await vi.advanceTimersByTimeAsync(60_000)
    expect(outcome()).toBe('waiting')
    await vi.advanceTimersByTimeAsync(70_000)
    expect(outcome()).toMatchObject({ code: 'network' })
  })

  it('is aborted when the connection closes, and nothing new is sent until it opens again', async () => {
    const hanging = hangingFetch()
    const slack = api(hanging.fetch)
    const outcome = watch(slack.history('C1', 1))
    await vi.advanceTimersByTimeAsync(0)
    slack.close()
    await vi.advanceTimersByTimeAsync(0)
    expect(outcome()).toMatchObject({ code: 'stopped' })
    await expect(slack.authTest()).rejects.toMatchObject({ code: 'stopped' })
    expect(hanging.urls).toHaveLength(1)
    slack.open()
    watch(slack.authTest())
    await vi.advanceTimersByTimeAsync(0)
    expect(hanging.urls).toHaveLength(2)
    slack.close()
  })
})
