import { afterEach, describe, expect, it, vi } from 'vitest'
import { createDeskControls } from '../../../src/main/desk/deskControls'
import type { DeskAntLogin, DeskLogin, DeskLoginRun } from '../../../src/main/desk/deskPiece'
import { loginDesk } from '../../../src/main/desk/loginDesk'
import { log } from '../../../src/main/log/logger'
import { deskWorld } from './deskWorld'

/** A turn Claude Code refused for its login. */
const EXPIRED = { text: 'Failed to authenticate: OAuth session expired and could not be refreshed', loginRefused: true }
const LOGIN_LIMIT_MS = 10 * 60_000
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

const ANT_LIMIT_MS = 5 * 60_000
const ANT_URL = 'https://platform.claude.com/oauth/authorize?client_id=abc&state=s2'
const ANT_CODE = 'antcode_0123456789#state_0123456789abcdef'

function fakeAnt(o: { bin?: string | null; outcome?: { ok: boolean; detail: string }; check?: Partial<Awaited<ReturnType<DeskAntLogin['check']>>> } = {}) {
  const antRuns: { bin: string; codes: string[]; cancelled: number }[] = []
  const antLogin: DeskAntLogin = {
    find: () => Promise.resolve(o.bin === undefined ? '/home/me/go/bin/ant' : o.bin),
    start: (bin) => {
      const run = { bin, codes: [] as string[], cancelled: 0 }
      antRuns.push(run)
      return {
        url: () => Promise.resolve(ANT_URL),
        submit: (code) => { run.codes.push(code); return Promise.resolve(o.outcome ?? { ok: true, detail: '' }) },
        cancel: () => { run.cancelled += 1 },
      }
    },
    check: () => Promise.resolve({ ok: true, detail: '', overriddenBy: [], ...o.check }),
  }
  return { antLogin, antRuns }
}

async function world(o: Parameters<typeof fakeLogin>[0] = {}, a: Parameters<typeof fakeAnt>[0] = {}) {
  const w = await deskWorld()
  const f = { ...fakeLogin(o), ...fakeAnt(a) }
  const stop = loginDesk({ ...w.parts, login: f.login, antLogin: f.antLogin })
  const offered = async (): Promise<string> => {
    w.turnEnded({ residentId: 'r1', ...EXPIRED, origin: 'slack' })
    await vi.waitFor(() => { if (w.slack.posts().length === 0) throw new Error('no offer yet') })
    return w.slack.posts()[0]?.ts ?? ''
  }
  return { ...w, ...f, stop, offered }
}

afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks() })

describe('loginDesk', () => {
  it('offers a sign-in once when Claude Code refused its login, whatever other residents then report', async () => {
    const w = await world()
    await w.offered()
    w.turnEnded({ residentId: 'r2', text: 'Not logged in · Please run /login', origin: 'cycle', loginRefused: true })
    await Promise.resolve()
    expect(w.slack.posts().map((p) => p.text)).toEqual([expect.stringContaining('Reply `login` in this thread')])
    expect(w.slack.posts()[0]?.thread).toBeNull()
  })

  it.each([
    "The `ant` login expired on 11 Nov, so the session can't push the change. Run `ant auth login` there and I will carry on.",
    'The CI job says: not logged in. Please run /login',
  ])('offers nothing for a resident\'s own words about a login: %s', async (text) => {
    const w = await world({ token: true })
    w.turnEnded({ residentId: 'r1', text, origin: 'slack' })
    await new Promise((resolve) => { setImmediate(resolve) })
    expect(w.slack.posts()).toEqual([])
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

describe('loginDesk: login ant', () => {
  const TASK = '1700000000.123456'
  /** A thread Regent works in. */
  async function inTask(a: Parameters<typeof fakeAnt>[0] = {}) {
    const w = await world({}, a)
    w.bridge.tasks.open(TASK, 'push the agent')
    w.bridge.tasks.addResident(TASK, 'r1')
    const last = (): string => w.slack.posts().at(-1)?.text ?? ''
    return { ...w, last }
  }

  it('in a task\'s thread posts the Console page, types the code in, checks it and tells Regent; no resident restarts and the task stays open', async () => {
    const w = await inTask()
    expect(await w.say(TASK, 'login ant')).toBe(true)
    expect(w.last()).toContain('<https://platform.claude.com/oauth/authorize?client_id=abc&amp;state=s2|the Claude Console sign-in page>')
    expect(w.last()).toContain('stops by itself in 5 minutes')
    expect(w.last()).toContain('bill the Console organisation')
    expect(await w.say(TASK, ANT_CODE)).toBe(true)
    expect(w.antRuns).toEqual([{ bin: '/home/me/go/bin/ant', codes: [ANT_CODE], cancelled: 0 }])
    expect(w.last()).toBe('Signed in to `ant`, and `ant models list` works.')
    expect(w.notes).toEqual([{ id: 'r1', label: 'Signed in to ant', origin: 'slack', text: expect.stringContaining(`[Apiary sign-in, task ${TASK}]`) as string }])
    expect(w.restarted).toEqual([])
    expect(w.runs).toEqual([])
    expect(w.bridge.tasks.get(TASK)?.state).toBe('open')
  })

  it('takes `login ant` as a message of its own, and closes that thread after', async () => {
    const w = await world()
    expect(await w.say('', 'Login ant', 'task')).toBe(true)
    const thread = w.slack.posts().at(-1)?.thread ?? ''
    await w.say(thread, ANT_CODE)
    expect(w.bridge.tasks.get(thread)?.state).toBe('done')
    expect(w.notes[0]?.origin).toBe('note')
  })

  it('keeps the address and the code out of the log and out of what Regent is told', async () => {
    const spies = (['debug', 'info', 'warn', 'error'] as const).map((level) => vi.spyOn(log, level))
    const w = await inTask()
    await w.say(TASK, 'login ant')
    await w.say(TASK, ANT_CODE)
    const kept = JSON.stringify([spies.map((s) => s.mock.calls), w.notes])
    expect(w.notes).toHaveLength(1)
    for (const secret of ['antcode_0123456789', 'state_0123456789abcdef', 'oauth/authorize']) expect(kept).not.toContain(secret)
  })

  it('never hands Regent a code that comes when no sign-in waits for it', async () => {
    const w = await inTask()
    vi.useFakeTimers()
    await w.say(TASK, 'login ant')
    await vi.advanceTimersByTimeAsync(ANT_LIMIT_MS)
    expect(w.antRuns[0]?.cancelled).toBe(1)
    expect(w.last()).toBe('The sign-in timed out and was stopped. Reply `login ant` to start again.')
    expect(await w.say(TASK, ANT_CODE)).toBe(true)
    expect(w.last()).toContain('no sign-in waits for one')
    expect(await w.say(TASK, 'please look at paratoo-fdcp#3273')).toBe(false)
  })

  it('says where to install it when only Apache Ant or none is there, and starts nothing', async () => {
    const w = await inTask({ bin: null })
    await w.say(TASK, 'login ant')
    expect(w.last()).toContain('https://platform.claude.com/docs/en/cli-sdks-libraries/cli/quickstart')
    expect(w.antRuns).toEqual([])
    expect(await w.say(TASK, 'carry on without it')).toBe(false)
  })

  it('runs one sign-in at a time, whichever it is', async () => {
    const w = await inTask()
    await w.say('', 'login', 'task')
    await w.say(TASK, 'login ant')
    expect(w.last()).toBe('A sign-in is already waiting for its code in another thread.')
    expect(w.antRuns).toEqual([])
    expect(w.runs).toHaveLength(1)
  })

  it('a cancel while ant is still being looked for starts nothing', async () => {
    const w = await inTask()
    let found: (bin: string) => void = () => {}
    w.antLogin.find = () => new Promise((resolve) => { found = resolve })
    const started = w.say(TASK, 'login ant')
    await vi.waitFor(async () => { expect(await w.say(TASK, 'cancel')).toBe(true) })
    found('/home/me/go/bin/ant')
    await started
    expect(w.last()).toBe('Sign-in stopped.')
    expect(w.antRuns.every((r) => r.cancelled === 1)).toBe(true)
  })

  it('says so when a variable overrides the sign-in, to the owner and to Regent', async () => {
    const w = await inTask({ check: { overriddenBy: ['ANTHROPIC_API_KEY'] } })
    await w.say(TASK, 'login ant')
    await w.say(TASK, ANT_CODE)
    expect(w.last()).toContain('sets `ANTHROPIC_API_KEY`, which `ant` uses instead')
    expect(w.notes[0]?.text).toContain('ANTHROPIC_API_KEY')
  })

  it('a refused code or a failed check is said, escaped, and Regent is not told it worked', async () => {
    const refused = await inTask({ outcome: { ok: false, detail: 'pasted state does not match <!channel>' } })
    await refused.say(TASK, 'login ant')
    await refused.say(TASK, ANT_CODE)
    expect(refused.last()).toBe('The sign-in did not work: pasted state does not match &lt;!channel&gt; Reply `login ant` to try again.')
    const unchecked = await inTask({ check: { ok: false, detail: '403 Forbidden' } })
    await unchecked.say(TASK, 'login ant')
    await unchecked.say(TASK, ANT_CODE)
    expect(unchecked.last()).toContain('`ant models list` then failed: 403 Forbidden')
    expect([...refused.notes, ...unchecked.notes]).toEqual([])
  })

  it('Regent\'s offer goes to the task\'s thread once an hour, with the billing line, and starts nothing', async () => {
    const w = await inTask()
    const posted: string[] = []
    const { slack } = createDeskControls(w.parts, { posted: (t) => { posted.push(t) }, startBegan: () => {}, startEnded: () => {}, watchedAlone: () => {}, quietWhen: () => {} })
    expect(await slack.offerAntLogin(TASK)).toBe(true)
    expect(await slack.offerAntLogin(TASK)).toBe(false)
    expect(w.slack.posts()).toHaveLength(1)
    expect(w.slack.posts()[0]).toMatchObject({ thread: TASK, text: expect.stringContaining('Reply `login ant` in this thread') as string })
    expect(w.last()).toContain('bill the Console organisation')
    expect(posted).toEqual([TASK])
    expect(w.antRuns).toEqual([])
    await expect(slack.offerAntLogin('1.1')).rejects.toThrow('unknown or already finished')
  })
})
