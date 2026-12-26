/** One reading of the machine's processes, and what it says of every agent's sessions. */
import { describe, expect, it, vi } from 'vitest'
import { asSessionId, PROVIDER_IDS, type ProviderId, type SessionId } from '@shared/domain/ids'
import { parseProcessTable, type ProcessTable, type Unlisted } from '../../../src/main/exec/processTable'
import { createAntigravityProcesses } from '../../../src/main/providers/antigravity/launch'
import { RunningSessions } from '../../../src/main/providers/runningSessions'
import type { ProviderAdapter, RunningPrograms } from '../../../src/main/providers/types'
import { claudeAgentStub } from '../../fixtures/claudeAdapterStub'
import { adapterOf } from '../../fixtures/plainIds'
import { bareAgent } from '../../fixtures/bareAgent'
import { runs } from '../../fixtures/running'

const A = asSessionId('aaaaaaaa-0000-4000-8000-000000000001')
const B = asSessionId('aaaaaaaa-0000-4000-8000-000000000002')
const C = asSessionId('aaaaaaaa-0000-4000-8000-000000000003')
const TABLE = parseProcessTable('')

type Agent = Pick<ProviderAdapter, 'id' | 'runningIn'>
const agent = (id: ProviderId, answer: () => Promise<RunningPrograms | null>): Agent => ({ id, runningIn: answer })
const open = (...sessions: SessionId[]): RunningPrograms => ({ sessions: sessions.map((id) => runs(id)), unnamed: false })

function world(agents: Agent[], own: SessionId[] = [], table: ProcessTable | Unlisted = TABLE) {
  const processes = vi.fn(async () => table)
  return { processes, running: new RunningSessions({ agents: () => agents, processes, ownSessions: () => own }) }
}

describe('a look at what runs', () => {
  it('reads the processes once, however many agents there are, and hands each the same reading', async () => {
    const asked = PROVIDER_IDS.map((id) => ({ id, runningIn: vi.fn(async () => open()) }))
    const { running, processes } = world(asked)
    await running.look()
    expect(processes).toHaveBeenCalledTimes(1)
    for (const { runningIn } of asked) expect(runningIn.mock.calls).toEqual([[TABLE]])
    await running.shown()
    expect(processes).toHaveBeenCalledTimes(2)
  })

  it('is one answer for every agent', async () => {
    const now = await world([agent('claude', async () => ({ sessions: [runs(A), runs(B, { own: true })], unnamed: false })), agent('antigravity', async () => ({ ...open(C), unnamed: true }))]).running.look()
    expect([A, B, C].map((id) => [now.isRunning(id), now.elsewhere(id).length])).toEqual([[true, 1], [true, 0], [true, 1]])
    expect((['claude', 'antigravity'] as const).map((id) => now.hasUnnamed(id))).toEqual([false, true])
  })

  it('counts what is open in Apiary itself, which some programs do not say, and never as elsewhere', async () => {
    const now = await world([agent('codex', async () => null)], [A]).running.look()
    expect([now.isRunning(A), now.elsewhere(A), now.knows('codex')]).toEqual([true, [], false])
  })

  it('cannot tell of any agent when the processes cannot be read, nor of one whose look fails', async () => {
    const claude = agent('claude', async () => open(A))
    for (const why of ['no ps', 'failed'] as const) expect((await world([claude], [], why).running.look()).whyUnknown('claude')).toBe(why)
    const now = await world([claude, agent('antigravity', async () => { throw new Error('no') })]).running.look()
    expect([now.whyUnknown('claude'), now.whyUnknown('antigravity')]).toEqual([null, 'failed'])
  })
})

describe('the running marks', () => {
  it('stay as they were for an agent that cannot be told about now, and only for that one', async () => {
    let claude: RunningPrograms | null = open(A)
    let agy: RunningPrograms | null = open(B)
    const { running } = world([agent('claude', async () => claude), agent('antigravity', async () => agy)])
    expect([...await running.shown()]).toEqual([A, B])
    claude = open()
    agy = null
    expect([...await running.shown()]).toEqual([B])
    agy = open()
    expect([...await running.shown()]).toEqual([])
  })
})

describe('the agents\' own code', () => {
  it('finds each its own programs in one reading, and says where and what they do', async () => {
    const table = parseProcessTable([`50 1 01:00 agy --conversation ${B}`, '51 1 01:00 agy'].join('\n'))
    const live = { sessionId: A, pid: 40, own: false }
    const claude = claudeAgentStub(undefined, async () => [{ ...live, entrypoint: 'claude-vscode', status: 'shell' }, { ...live, pid: 41, entrypoint: 'cli', status: 'waiting' }, { ...live, pid: 42, entrypoint: 'sdk-cli', status: null }])
    const agy = { ...bareAgent(), id: 'antigravity' as const, nativeId: null, processes: createAntigravityProcesses({ binary: () => null }) }
    const now = await world([claude, agy].map((a) => adapterOf(a)), [], table).running.look()
    expect(now.elsewhere(A).map(({ where, status }) => [where, status])).toEqual([['VS Code', 'busy'], ['another terminal', 'waiting'], ['another program', null]])
    expect(now.elsewhere(B)).toEqual([runs(B, { pid: 50 })])
    expect([now.hasUnnamed('claude'), now.hasUnnamed('antigravity')]).toEqual([false, true])
  })
})
