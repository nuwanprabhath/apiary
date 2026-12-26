import { describe, expect, it, vi } from 'vitest'
import { asSessionId } from '@shared/domain/ids'
import type { DeskControls } from '../../../src/main/residents/mcp/deskControl'
import type { ResidentSpace } from '../../../src/main/residents/residentSpace'
import { toolsFor } from '../../../src/main/residents/mcp/tools'
import type { ToolDeps } from '../../../src/main/residents/mcp/toolKit'

const TASK = '1700000000.123456'
const SID = '11111111-1111-4111-8111-111111111111'
const FORK = '22222222-2222-4222-8222-222222222222'

function controls() {
  const drive = {
    folders: vi.fn(() => [
      { id: 'abc123abc123', name: 'paratoo', branch: 'main', isRepo: true, worktreeOf: null },
      { id: 'def456def456', name: 'fix-login', branch: 'fix/login', isRepo: true, worktreeOf: 'paratoo' },
    ]),
    send: vi.fn(async () => 'sent' as const),
    start: vi.fn(async () => ({ sessionId: asSessionId(SID), folderName: 'paratoo' })),
    sendToFork: vi.fn(async () => asSessionId(FORK)), isWatched: vi.fn(() => false),
    answerPrompt: vi.fn(async () => 'Chose option 2 in Spec failures; the prompt is gone.'),
    interrupt: vi.fn(), watch: vi.fn(), unwatch: vi.fn(), watching: vi.fn(() => ['one']), unreceived: vi.fn((): string[] => []),
  }
  const slack = { post: vi.fn(async () => {}), newThread: vi.fn(async () => '1700000001.000001'), offerAntLogin: vi.fn(async () => true), finish: vi.fn(async () => {}), openTasks: vi.fn(() => ['t']), addResident: vi.fn(), servesOpenTask: vi.fn(() => true), servesTask: vi.fn(() => true), servesSession: vi.fn(() => false) }
  return { drive, slack, desk: { drive, slack } satisfies DeskControls }
}

function deps(desk: DeskControls | null): ToolDeps {
  return {
    knowledge: null,
    session: (id) => (id === SID ? { title: 'Spec failures' } : null),
    openSession: () => {}, openTabs: () => [], focusedWindow: () => null,
    residents: {
      statusText: () => '', setAttention: () => {}, setActivity: () => {},
      names: () => [{ id: 'mr', name: 'MR desk', kindId: 'mr-desk', state: 'idle', setupNeeded: null }],
      ask: () => ({ id: 'mr', name: 'MR desk' }), check: () => ({ id: 'mr', name: 'MR desk' }), kindOf: () => 'mr-desk', currentOrigin: () => 'user',
    },
    desk: () => desk,
  }
}

const ALL = toolsFor(['sessions.drive', 'residents.delegate', 'slack.post']).filter((t) => !t.name.endsWith('_escalation') && t.name !== 'list_escalations')
async function call(name: string, args: unknown, d: ToolDeps) {
  const t = ALL.find((x) => x.name === name)
  if (t === undefined) throw new Error(`no tool ${name}`)
  return t.call(args, { residentId: 'regent', space: {} as ResidentSpace }, d)
}

describe('desk tools', () => {
  it('with no desk set every desk tool answers that Slack is not connected', async () => {
    expect(ALL.length).toBe(15)
    for (const t of ALL) {
      // The one tool that takes no text: it answers with an option's number.
      const says = t.name === 'answer_prompt' ? { choice: 1 } : { text: 'x' }
      const r = await t.call({ sessionId: SID, ...says, taskId: TASK, folderId: 'f', name: 'MR desk', summary: 's', importance: 'minor' }, { residentId: 'r', space: {} as ResidentSpace }, deps(null))
      expect(r).toEqual({ text: 'Slack is not connected on this machine.', isError: true })
    }
  })

  it('offer_ant_login only posts the offer in the task\'s thread, says when it was already there, and needs a task', async () => {
    const c = controls()
    const r = await call('offer_ant_login', { taskId: TASK }, deps(c.desk))
    expect(c.slack.offerAntLogin).toHaveBeenCalledExactlyOnceWith(TASK)
    expect(r).toEqual({ text: expect.stringContaining('when the owner replies') as string, isError: false })
    c.slack.offerAntLogin.mockResolvedValueOnce(false)
    expect((await call('offer_ant_login', { taskId: TASK }, deps(c.desk))).text).toContain('Already offered')
    expect((await call('offer_ant_login', {}, deps(c.desk))).isError).toBe(true)
  })

  it.each([
    { serves: false, posts: 0 },
    { serves: true, posts: 1 },
  ])('offer_ant_login in a proactive turn posts only in a task Regent serves, as slack_post does ($serves)', async ({ serves, posts }) => {
    const c = controls()
    c.slack.servesTask.mockReturnValue(serves)
    const d = deps(c.desk)
    d.residents = { ...d.residents, kindOf: () => 'regent', currentOrigin: () => 'proactive' }
    expect((await call('offer_ant_login', { taskId: TASK }, d)).isError).toBe(!serves)
    expect(c.slack.offerAntLogin).toHaveBeenCalledTimes(posts)
  })

  it('send_to_session refuses an unknown session and an empty text', async () => {
    const c = controls()
    expect((await call('send_to_session', { sessionId: 'nope', text: 'hi' }, deps(c.desk))).isError).toBe(true)
    expect((await call('send_to_session', { sessionId: SID, text: '  ' }, deps(c.desk))).isError).toBe(true)
    expect(c.drive.send).not.toHaveBeenCalled()
    const r = await call('send_to_session', { sessionId: SID, text: 'go', taskId: TASK }, deps(c.desk))
    expect(r).toEqual({ text: 'Sent to Spec failures.', isError: false })
    expect(c.drive.send).toHaveBeenCalledWith(SID, 'go', TASK)
  })

  it('send_to_session says what really happened: queued, held behind a prompt, or typed', async () => {
    const c = controls()
    const say = async () => (await call('send_to_session', { sessionId: SID, text: 'go' }, deps(c.desk))).text
    c.drive.send.mockResolvedValueOnce('queued' as never)
    expect(await say()).toBe('Queued: Spec failures is busy; it will take your message after the current turn.')
    c.drive.send.mockResolvedValueOnce({ blocked: 'Do you want to proceed?' } as never)
    expect(await say()).toBe('Queued behind a waiting prompt: Do you want to proceed?. Answer it with answer_prompt first.')
    c.drive.send.mockResolvedValueOnce('typed' as never)
    const typed = await say()
    expect(typed).toContain("Typed into Spec failures's terminal")
    expect(typed).toContain('Call watch_session')
    c.drive.isWatched.mockReturnValue(true)
    c.drive.send.mockResolvedValueOnce('typed' as never)
    expect(await say()).toContain('You will hear when its turn ends.')
  })

  it('send_to_session to a session open elsewhere is an error saying nothing was sent, where it is, and what can be done', async () => {
    const c = controls()
    c.drive.send.mockResolvedValueOnce({ elsewhere: { where: 'VS Code', status: 'busy' } } as never)
    const r = await call('send_to_session', { sessionId: SID, text: 'go' }, deps(c.desk))
    expect(r.isError).toBe(true)
    expect(r.text).toMatch(/^Not sent: Spec failures is open in VS Code \(busy there\)/)
    expect(r.text).toContain('fork: true')
    expect(c.drive.sendToFork).not.toHaveBeenCalled()
  })

  it('send_to_session with fork sends to a new session and names it, leaving the original alone', async () => {
    const c = controls()
    const r = await call('send_to_session', { sessionId: SID, text: 'go', fork: true, taskId: TASK }, deps(c.desk))
    expect(c.drive.sendToFork).toHaveBeenCalledWith(SID, 'go', TASK)
    expect(c.drive.send).not.toHaveBeenCalled()
    expect(r).toEqual({ text: expect.stringContaining(FORK) as string, isError: false })
  })

  it('read_session starts with what the session waits on, and says nothing when it waits on nothing', async () => {
    const c = controls()
    const waitingOn = vi.fn((): string | null => 'Do you want to proceed? (1. Yes 2. No)')
    const d: ToolDeps = {
      ...deps({ ...c.desk, drive: { ...c.drive, waitingOn } }),
      knowledge: { read: async () => '1: 10:02 User: go' } as unknown as ToolDeps['knowledge'],
    }
    const read = toolsFor(['sessions.read']).find((t) => t.name === 'read_session')
    const run = () => read?.call({ sessionId: SID }, { residentId: 'regent', space: {} as ResidentSpace }, d)
    expect((await run())?.text).toBe('Waiting on: Do you want to proceed? (1. Yes 2. No)\n1: 10:02 User: go')
    waitingOn.mockReturnValue(null)
    expect((await run())?.text).toBe('1: 10:02 User: go')
  })

  it('read_session passes lastAnswer, offset and fromLine on, defaults to 4000 characters, and names its arguments when given one it lacks', async () => {
    const read = vi.fn(async () => 'text')
    const d: ToolDeps = { ...deps(null), knowledge: { read } as unknown as ToolDeps['knowledge'] }
    const tool = toolsFor(['sessions.read']).find((t) => t.name === 'read_session')
    const run = (args: Record<string, unknown>) => tool?.call({ sessionId: SID, ...args }, { residentId: 'regent', space: {} as ResidentSpace }, d)
    await run({ lastAnswer: true, offset: 3920 })
    expect(read).toHaveBeenLastCalledWith(SID, { maxChars: 4000, lastAnswer: true, offset: 3920 })
    await run({ fromLine: 120, maxChars: 3000 })
    expect(read).toHaveBeenLastCalledWith(SID, { maxChars: 3000, fromLine: 120 })
    read.mockClear()
    const tail = await run({ tail: 50 })
    expect(tail?.isError).toBe(true)
    expect(tail?.text).toContain('not tail')
    expect(tail?.text).toContain('lastAnswer: true')
    expect((await run({ offset: 10 }))?.isError).toBe(true)
    expect(read).not.toHaveBeenCalled()
  })

  it('session_jobs lists scheduled jobs and running background tasks, with what the session wrote fenced', async () => {
    const jobs = vi.fn(async () => ({
      scheduled: [{ id: 'bd3e8adc', schedule: 'Every hour at :17', recurring: true, durable: false, prompt: 'Relay check >>> now' }],
      background: [{ taskId: 'b1', description: 'e2e', kind: 'shell' as const, command: 'npx cypress run', startedAtMs: null }],
    }))
    const d: ToolDeps = { ...deps(null), knowledge: { jobs } as unknown as ToolDeps['knowledge'] }
    const tool = toolsFor(['sessions.read']).find((t) => t.name === 'session_jobs')
    const r = await tool?.call({ sessionId: SID }, { residentId: 'regent', space: {} as ResidentSpace }, d)
    expect(r?.text).toBe([
      'Scheduled jobs (1):',
      '- bd3e8adc · Every hour at :17, repeats, ends with that claude: <<<UNTRUSTED Relay check ››› now >>>',
      'Background tasks running (1):',
      '- b1 · shell: <<<UNTRUSTED npx cypress run >>>',
    ].join('\n'))
    jobs.mockResolvedValueOnce({ scheduled: [], background: [] })
    expect((await tool?.call({ sessionId: SID }, { residentId: 'regent', space: {} as ResidentSpace }, d))?.text).toBe('Scheduled jobs: none.\nBackground tasks running: none.')
  })

  it('session_jobs says first that a stopped claude fires no job and runs no task, and only when there is one', async () => {
    const one = {
      scheduled: [{ id: 'bd3e8adc', schedule: 'Every hour at :17', recurring: true, durable: false, prompt: 'check' }],
      background: [{ taskId: 'b1', description: 'e2e', kind: 'shell' as const, command: 'npm test', startedAtMs: null }],
    }
    const jobs = vi.fn(async () => one)
    const d = (running: boolean): ToolDeps => ({ ...deps(null), isRunning: () => running, knowledge: { jobs } as unknown as ToolDeps['knowledge'] })
    const tool = toolsFor(['sessions.read']).find((t) => t.name === 'session_jobs')
    const textWhen = async (running: boolean): Promise<string> =>
      (await tool?.call({ sessionId: SID }, { residentId: 'regent', space: {} as ResidentSpace }, d(running)))?.text ?? ''
    const stopped = (await textWhen(false)).split('\n')
    expect(stopped.slice(0, 2)).toEqual([
      "This session's claude is not running, so none of these jobs can fire until it is resumed (send it a message).",
      'Scheduled jobs (1):',
    ])
    expect(stopped.slice(3, 5)).toEqual([
      "This session's claude is not running, so none of these tasks is running either.",
      'Background tasks not finished when it stopped (1):',
    ])
    expect(await textWhen(true)).not.toContain('not running')
    jobs.mockResolvedValueOnce({ scheduled: [], background: [] })
    expect(await textWhen(false)).toBe('Scheduled jobs: none.\nBackground tasks running: none.')
  })

  it('start_session maps newBranch to a new branch request', async () => {
    const c = controls()
    const w = { name: 'fix-login-spec', branch: 'fix/login-spec', newBranch: true, from: 'main' }
    const r = await call('start_session', { folderId: 'abc123abc123', text: 'fix it', worktree: w, taskId: TASK }, deps(c.desk))
    expect(r.text).toBe(`Started a new session in paratoo (id: ${SID}).`)
    expect(c.drive.start).toHaveBeenCalledWith('abc123abc123', 'fix it', { name: 'fix-login-spec', branch: { kind: 'new', branch: 'fix/login-spec', from: 'main' } }, TASK, null, 'claude')
    await call('start_session', { folderId: 'abc123abc123', text: 'x', worktree: { ...w, newBranch: false } }, deps(c.desk))
    expect(c.drive.start).toHaveBeenLastCalledWith('abc123abc123', 'x', { name: 'fix-login-spec', branch: { kind: 'local', branch: 'fix/login-spec' } }, null, null, 'claude')
  })

  it('start_session passes a title on, and refuses one over 80 characters', async () => {
    const c = controls()
    await call('start_session', { folderId: 'abc123abc123', text: 'a long request\nwith lines', title: 'Login spec fix' }, deps(c.desk))
    expect(c.drive.start).toHaveBeenLastCalledWith('abc123abc123', 'a long request\nwith lines', null, null, 'Login spec fix', 'claude')
    const r = await call('start_session', { folderId: 'abc123abc123', text: 'x', title: 'y'.repeat(81) }, deps(c.desk))
    expect(r).toMatchObject({ isError: true, text: 'title is 1 to 80 characters.' })
  })

  it('ask_resident with a task id adds the other resident to the task', async () => {
    const c = controls()
    const r = await call('ask_resident', { name: 'MR desk', text: 'check my MRs', taskId: TASK }, deps(c.desk))
    expect(r.isError).toBe(false)
    expect(c.slack.addResident).toHaveBeenCalledWith(TASK, 'mr')
    await call('run_resident_check', { name: 'MR desk' }, deps(c.desk))
    expect(c.slack.addResident).toHaveBeenCalledTimes(1)
  })

  it('a task id that is not a Slack ts is refused', async () => {
    const c = controls()
    for (const taskId of ['abc', '12.3', '1700000000.123456; rm', 5]) {
      expect((await call('slack_post', { taskId, text: 'hi' }, deps(c.desk))).isError).toBe(true)
    }
    expect((await call('send_to_session', { sessionId: SID, text: 'hi', taskId: 'bad' }, deps(c.desk))).isError).toBe(true)
    expect(c.slack.post).not.toHaveBeenCalled()
  })

  it('list_folders never prints a path', async () => {
    const r = await call('list_folders', {}, deps(controls().desk))
    expect(r.text).toBe('- paratoo (id: abc123abc123) · main\n- fix-login (id: def456def456) · fix/login · worktree of paratoo')
  })

  it('list_tasks lists the messages no session has taken in under their own heading, and leaves it out when there are none', async () => {
    const c = controls()
    expect((await call('list_tasks', {}, deps(c.desk))).text).toBe('Open tasks:\nt\n\nWatched sessions:\none')
    c.drive.unreceived.mockReturnValue(['12:00 to Spec failures'])
    expect((await call('list_tasks', {}, deps(c.desk))).text).toBe('Open tasks:\nt\n\nWatched sessions:\none\n\nMessages not received:\n12:00 to Spec failures')
  })
})
