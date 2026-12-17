import { describe, expect, it, vi } from 'vitest'
import { asSessionId } from '@shared/domain/ids'
import type { DeskControls } from '../../../src/main/residents/mcp/deskControl'
import type { ResidentSpace } from '../../../src/main/residents/residentSpace'
import { toolsFor } from '../../../src/main/residents/mcp/tools'
import type { ToolDeps } from '../../../src/main/residents/mcp/toolKit'

const TASK = '1700000000.123456'
const SID = '11111111-1111-4111-8111-111111111111'

function controls() {
  const drive = {
    folders: vi.fn(() => [
      { id: 'abc123abc123', name: 'paratoo', branch: 'main', isRepo: true, worktreeOf: null },
      { id: 'def456def456', name: 'fix-login', branch: 'fix/login', isRepo: true, worktreeOf: 'paratoo' },
    ]),
    send: vi.fn(async () => 'sent' as const),
    start: vi.fn(async () => ({ sessionId: asSessionId(SID), folderName: 'paratoo' })),
    answerPrompt: vi.fn(async () => 'Chose option 2 in Spec failures; the prompt is gone.'),
    interrupt: vi.fn(), watch: vi.fn(), unwatch: vi.fn(), watching: vi.fn(() => ['one']),
  }
  const slack = { post: vi.fn(async () => {}), newThread: vi.fn(async () => '1700000001.000001'), finish: vi.fn(async () => {}), openTasks: vi.fn(() => ['t']), addResident: vi.fn(), servesOpenTask: vi.fn(() => true), servesTask: vi.fn(() => true), servesSession: vi.fn(() => false) }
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
    expect(ALL.length).toBe(14)
    for (const t of ALL) {
      const r = await t.call({ sessionId: SID, text: 'x', taskId: TASK, folderId: 'f', name: 'MR desk', summary: 's', importance: 'minor' }, { residentId: 'r', space: {} as ResidentSpace }, deps(null))
      expect(r).toEqual({ text: 'Slack is not connected on this machine.', isError: true })
    }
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
    expect(await say()).toContain("Typed into Spec failures's terminal")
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

  it('start_session maps newBranch to a new branch request', async () => {
    const c = controls()
    const w = { name: 'fix-login-spec', branch: 'fix/login-spec', newBranch: true, from: 'main' }
    const r = await call('start_session', { folderId: 'abc123abc123', text: 'fix it', worktree: w, taskId: TASK }, deps(c.desk))
    expect(r.text).toBe(`Started a new session in paratoo (id: ${SID}).`)
    expect(c.drive.start).toHaveBeenCalledWith('abc123abc123', 'fix it', { name: 'fix-login-spec', branch: { kind: 'new', branch: 'fix/login-spec', from: 'main' } }, TASK)
    await call('start_session', { folderId: 'abc123abc123', text: 'x', worktree: { ...w, newBranch: false } }, deps(c.desk))
    expect(c.drive.start).toHaveBeenLastCalledWith('abc123abc123', 'x', { name: 'fix-login-spec', branch: { kind: 'local', branch: 'fix/login-spec' } }, null)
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
})
