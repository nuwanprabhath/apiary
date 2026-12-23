import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { userEvent } from 'vitest/browser'
import { isRecord } from '@shared/guards'
import type { WindowMemory } from '@shared/domain/log'
import { startWindowMemoryLog } from '../../src/renderer/state/windowMemoryLog'
import { heldNow } from '../../src/renderer/state/heldMemory'
import { renderApp } from './renderApp'
import { message, type FakeSession } from './fakeApiary'
import { sidebarSession, until } from './helpers'

const MINUTE = 60_000
const SECRET = 'a sentence only the person wrote'
const session = (sessionId: string, title: string, text: string): FakeSession => ({
  sessionId, title, projectPath: '/fixture/work-a', gitBranch: 'main', messages: [message(`${title}-0`, 'user', text)],
})
const FIRST = session('77777777-7777-4777-8777-777777777771', 'Long session', SECRET.repeat(100))
const SECOND = session('77777777-7777-4777-8777-777777777772', 'Short session', 'hi')

const memory = (privateMb: number): WindowMemory => ({
  pid: 42, privateKb: privateMb * 1024, heapUsedKb: 50 * 1024, heapHeldKb: 90 * 1024, pageUsedKb: 1024, pageHeldKb: 2048,
})

describe('the window memory log', () => {
  let stop = (): void => {}
  beforeEach(() => { vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] }) })
  afterEach(() => { stop(); vi.useRealTimers() })

  it('writes one line in five minutes while steady, and one at once when the window grew or shrank by 64 MB', async () => {
    const { fake } = await renderApp({ sessions: [FIRST] })
    let size = 200
    fake.override('windowMemory', async () => memory(size))
    stop = startWindowMemoryLog()
    const lines = (): unknown[][] => fake.callsTo('logWrite')
      .filter(([, scope]) => scope === 'memory')
      .map(([, , text, fields]) => [text, isRecord(fields) ? fields.changedMb : null])
    const minutes = async (n: number): Promise<void> => {
      for (let i = 0; i < n; i++) {
        const before = fake.callsTo('windowMemory').length
        await vi.advanceTimersByTimeAsync(MINUTE)
        await expect.poll(() => fake.callsTo('windowMemory').length).toBe(before + 1)
      }
    }

    await minutes(5)
    await expect.poll(lines).toEqual([['window', 0]])
    size = 300
    await minutes(1)
    // The sixth sample is also the scheduled one: a jump says so rather than writing twice.
    await expect.poll(lines).toEqual([['window', 0], ['window grew', 100]])
    size = 210
    await minutes(1)
    await expect.poll(lines).toEqual([['window', 0], ['window grew', 100], ['window shrank', -90]])
  })

  it('says how much the open transcript keeps, lets go of it with the tab, and never writes a word of it', async () => {
    const { fake } = await renderApp({ sessions: [FIRST, SECOND] })
    await userEvent.click(sidebarSession(FIRST.title))
    await until(() => heldNow().transcriptMessages === 1)
    expect(heldNow().transcriptChars).toBeGreaterThan(SECRET.length * 100)
    expect(heldNow().treeSessions).toBe(2)

    stop = startWindowMemoryLog()
    await vi.advanceTimersByTimeAsync(MINUTE)
    await expect.poll(() => fake.callsTo('logWrite').filter(([, scope]) => scope === 'memory').length).toBe(1)
    const [line] = fake.callsTo('logWrite').filter(([, scope]) => scope === 'memory')
    expect(line?.[3]).toMatchObject({ pid: 1, transcripts: 1, heapUsedMb: 40, heapHeldMb: 60 })
    expect(JSON.stringify(line)).not.toContain('sentence')

    await userEvent.click(sidebarSession(SECOND.title))
    await until(() => (heldNow().transcriptChars ?? 0) < SECRET.length * 100)
  })
})
