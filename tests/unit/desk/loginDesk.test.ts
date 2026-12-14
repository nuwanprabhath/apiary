import { afterEach, describe, expect, it, vi } from 'vitest'
import type { DeskLogin, DeskLoginRun } from '../../../src/main/desk/deskPiece'
import { LOGIN_LIMIT_MS, loginDesk } from '../../../src/main/desk/loginDesk'
import { deskWorld } from './deskWorld'

/** What a resident's turn ends with when Claude Code's login has run out (2.1.341's words). */
const EXPIRED = 'API Error: 401 · Login expired. Please run /login'
const URL = 'https://claude.ai/oauth/authorize?code=true&state=s1'

function fakeLogin(o: { token?: boolean; outcome?: { ok: boolean; detail: string } } = {}) {
  const runs: { codes: string[]; cancelled: number }[] = []
  const login: DeskLogin = {
    account: () => ({ label: 'Work', token: o.token ?? false }),
    start: (): DeskLoginRun => {
      const run = { codes: [] as string[], cancelled: 0 }
      runs.push(run)
      return {
        url: () => Promise.resolve(URL),
        submit: (code) => { run.codes.push(code); return Promise.resolve(o.outcome ?? { ok: true, detail: 'Login successful.' }) },
        cancel: () => { run.cancelled += 1 },
      }
    },
  }
  return { login, runs }
}

async function world(o: Parameters<typeof fakeLogin>[0] = {}) {
  const w = await deskWorld()
  const f = fakeLogin(o)
  const stop = loginDesk({ ...w.parts, login: f.login })
  const offered = async (): Promise<string> => {
    w.turnEnded({ residentId: 'r1', text: EXPIRED, origin: 'slack' })
    await vi.waitFor(() => { if (w.slack.posts().length === 0) throw new Error('no offer yet') })
    return w.slack.posts()[0]?.ts ?? ''
  }
  return { ...w, ...f, stop, offered }
}

afterEach(() => { vi.useRealTimers() })

describe('loginDesk', () => {
  it('offers a sign-in once for a reply that is Claude refusing its login, not for a resident talking about logins', async () => {
    const w = await world()
    w.turnEnded({ residentId: 'r1', text: 'I fixed the login page; the tests pass now.', origin: 'user' })
    w.turnEnded({ residentId: 'r1', text: `${'A long review of the auth code. '.repeat(60)} Please run /login`, origin: 'user' })
    await w.offered()
    w.turnEnded({ residentId: 'r2', text: 'Not logged in · Please run /login', origin: 'cycle' })
    await Promise.resolve()
    expect(w.slack.posts().map((p) => p.text)).toEqual([expect.stringContaining('Reply `login` in this thread')])
    expect(w.slack.posts()[0]?.thread).toBeNull()
  })

  it('`login` in the offer thread posts the sign-in page, takes the code, signs in and restarts the residents', async () => {
    const w = await world()
    const thread = await w.offered()
    expect(await w.say(thread, 'login')).toBe(true)
    const steps = w.slack.posts().at(-1)?.text ?? ''
    expect(steps).toContain('<https://claude.ai/oauth/authorize?code=true&amp;state=s1|the Claude sign-in page>')
    expect(steps).toContain('sign in as the Work account')
    expect(await w.say(thread, ' abc123#state456 ')).toBe(true)
    expect(w.runs[0]?.codes).toEqual(['abc123#state456'])
    const said = w.slack.posts().map((p) => p.text)
    expect(said).toContain('Signed in. Restarting the residents so they use it…')
    expect(said.at(-1)).toBe('Done: restarted Regent.')
    expect(w.restarted).toEqual(['r1'])
    expect(w.notes).toEqual([])
  })

  it('asks again for text that is not a code, and says what claude said when the code is refused', async () => {
    const w = await world({ outcome: { ok: false, detail: 'OAuth error: invalid_grant' } })
    const thread = await w.offered()
    await w.say(thread, 'login')
    await w.say(thread, 'what code?')
    expect(w.slack.posts().at(-1)?.text).toContain('does not look like the code')
    await w.say(thread, 'abc123#state456')
    expect(w.slack.posts().at(-1)?.text).toBe('The sign-in did not work: OAuth error: invalid_grant Reply `login` to try again.')
    expect(w.restarted).toEqual([])
    expect(w.bridge.tasks.get(thread)?.state).not.toBe('open')
    expect(await w.say(thread, 'login')).toBe(true)
    expect(w.runs).toHaveLength(2)
  })

  it('takes `login` as a message of its own, but not as a reply in another thread', async () => {
    const w = await world()
    w.bridge.tasks.open('9.9', 'other task')
    expect(await w.say('9.9', 'login')).toBe(false)
    expect(await w.say('', 'Login', 'task')).toBe(true)
    expect(w.runs).toHaveLength(1)
  })

  it('stops the sign-in on `cancel` and after 10 minutes', async () => {
    const w = await world()
    const thread = await w.offered()
    await w.say(thread, 'login')
    await w.say(thread, 'cancel')
    expect(w.runs[0]?.cancelled).toBe(1)
    expect(w.slack.posts().at(-1)?.text).toBe('Sign-in stopped.')
    vi.useFakeTimers()
    await w.say(thread, 'login')
    await vi.advanceTimersByTimeAsync(LOGIN_LIMIT_MS)
    expect(w.runs[1]?.cancelled).toBe(1)
    expect(w.slack.posts().at(-1)?.text).toBe('The sign-in timed out and was stopped. Reply `login` to start again.')
  })

  it('with a sign-in token the offer says to make a new token, and `login` starts nothing', async () => {
    const w = await world({ token: true })
    await w.offered()
    expect(w.slack.posts()[0]?.text).toContain('Run `claude setup-token`')
    expect(await w.say('', 'login', 'task')).toBe(true)
    expect(w.runs).toEqual([])
  })
})
