import { describe, expect, it, vi } from 'vitest'
import type { ResidentConfig } from '@shared/domain/residents'
import { CYCLE_ACTION_ID, MR_DESK_KIND } from '@shared/domain/residents'
import type { RunCommand } from '../../../src/main/residents/quickActionCommand'
import { at } from '../../contract/must'
import { FRIDAY, build, regent } from './support'

const desk = (over: Partial<ResidentConfig> = {}): ResidentConfig => regent({ id: 'desk', kind: MR_DESK_KIND, name: 'MR Desk', ...over })

/** The desk's own drafts check (`mra drafts`, run on start and after answers), answered at once: none. */
const isDraftsCheck = (argv: string[]): boolean => argv.at(-1) === 'drafts'

/** A command runner whose runs wait until the test settles them, in the order they started. */
function heldRunner(): { run: RunCommand; held: { argv: string[]; release: (out: string) => void; fail: (e: Error) => void }[] } {
  const held: { argv: string[]; release: (out: string) => void; fail: (e: Error) => void }[] = []
  const run: RunCommand = (argv) => (isDraftsCheck(argv)
    ? Promise.resolve('{"drafts": [], "total": 0}')
    : new Promise<string>((resolve, reject) => { held.push({ argv, release: resolve, fail: reject }) }))
  return { run, held }
}

function deskService(run: RunCommand, config = desk()) {
  return build([config], { kinds: { setup: () => null, prepare: undefined }, run })
}

describe('a quick action shows that it is happening', () => {
  it('while a command is held the resident is working with its words, and the chat names what was asked', async () => {
    vi.setSystemTime(FRIDAY(12))
    const { run, held } = heldRunner()
    const { service } = deskService(run)
    service.start()
    const done = service.quickAction('desk', 'desk')
    expect(at(service.list(), 0)).toMatchObject({ state: 'working', activity: 'Reading the desk' })
    await vi.waitFor(() => { expect(held).toHaveLength(1) })
    expect(at(service.list(), 0)).toMatchObject({ state: 'working', activity: 'Reading the desk' })
    expect(service.history('desk').map((m) => [m.role, m.text, m.action])).toEqual([['user', 'Show the desk', true]])

    at(held, 0).release('| MR | state |\n')
    await done
    expect(service.history('desk').map((m) => [m.role, m.text])).toEqual([['user', 'Show the desk'], ['assistant', '| MR | state |']])
    expect(at(service.list(), 0)).toMatchObject({ state: 'idle', activity: null })
  })

  it('a failing command ends idle, with the error in the chat', async () => {
    vi.setSystemTime(FRIDAY(12))
    const { run, held } = heldRunner()
    const { service } = deskService(run)
    service.start()
    const done = service.quickAction('desk', 'stats-week')
    await vi.waitFor(() => { expect(held).toHaveLength(1) })
    expect(at(service.list(), 0).activity).toBe("Counting last week's MRs")
    at(held, 0).fail(new Error('glab: 401 Unauthorized'))
    await done
    expect(service.history('desk').at(-1)?.text).toBe('**Stats: last week** failed: glab: 401 Unauthorized')
    expect(at(service.list(), 0)).toMatchObject({ state: 'idle', activity: null })
  })

  it('two overlapping actions keep it working until both end; the newest one speaks', async () => {
    vi.setSystemTime(FRIDAY(12))
    const { run, held } = heldRunner()
    const { service } = deskService(run)
    service.start()
    const first = service.quickAction('desk', 'desk')
    const second = service.quickAction('desk', 'stats-month')
    await vi.waitFor(() => { expect(held).toHaveLength(2) })
    expect(at(service.list(), 0).activity).toBe("Counting last month's MRs")
    at(held, 1).release('stats')
    await second
    expect(at(service.list(), 0)).toMatchObject({ state: 'working', activity: 'Reading the desk' })
    at(held, 0).release('desk')
    await first
    expect(at(service.list(), 0)).toMatchObject({ state: 'idle', activity: null })
  })

  it('a prompt action and Check now say their words until the model says what it does', async () => {
    vi.setSystemTime(FRIDAY(12))
    const { run } = heldRunner()
    const { service } = deskService(run)
    service.start()
    await service.quickAction('desk', 'baseline')
    expect(at(service.list(), 0)).toMatchObject({ state: 'working', activity: 'Marking the backlog as seen' })
    const other = deskService(run, desk({ id: 'desk2' })).service
    other.start()
    await other.quickAction('desk2', CYCLE_ACTION_ID)
    expect(other.list()[0]).toMatchObject({ state: 'working', activity: 'Checking your MRs' })
  })

  it('hands the kind the weekly usage just before a cycle prompt, and not before an ordinary message', async () => {
    vi.setSystemTime(FRIDAY(12))
    const { run } = heldRunner()
    const beforeCycle = vi.fn()
    const { service } = build([desk()], { kinds: { setup: () => null, prepare: undefined, beforeCycle }, run, weekly: 83 })
    service.start()
    await service.send('desk', 'what is waiting on me?')
    expect(beforeCycle).not.toHaveBeenCalled()
    await service.quickAction('desk', CYCLE_ACTION_ID)
    expect(beforeCycle).toHaveBeenCalledTimes(1)
    expect(beforeCycle.mock.calls[0]?.[2]).toEqual({ weeklyPercent: 83 })
  })

  it('turning a resident on says "Starting" until its claude is up', async () => {
    vi.setSystemTime(FRIDAY(12))
    const { run } = heldRunner()
    const { service, settings } = deskService(run, desk({ enabled: false }))
    service.start()
    expect(at(service.list(), 0).state).toBe('asleep')
    settings.change([desk()])
    expect(at(service.list(), 0)).toMatchObject({ state: 'working', activity: 'Starting' })
    await vi.waitFor(() => { expect(at(service.list(), 0)).toMatchObject({ state: 'idle', activity: null }) })
  })
})

describe('what waits on the user to finish', () => {
  it('shows the desk\'s unpublished drafts from `mra drafts`, reads them again after an answer, and drops them once published', async () => {
    vi.setSystemTime(FRIDAY(12))
    let answer = '{"drafts": [{"iid": 1735, "count": 1}, {"iid": 1730, "count": 2}], "total": 3}'
    const calls: string[][] = []
    const run: RunCommand = async (argv) => { calls.push(argv); return isDraftsCheck(argv) ? answer : '' }
    const { service } = deskService(run)
    service.start()
    await vi.waitFor(() => { expect(at(service.list(), 0).pending).toEqual({ count: 3, summary: '3 unpublished drafts', items: ['!1735', '!1730 (2)'] }) })
    answer = '{"drafts": [], "total": 0}'
    await service.quickAction('desk', 'desk')
    await vi.waitFor(() => { expect(at(service.list(), 0).pending).toBeNull() })
    expect(calls.filter(isDraftsCheck)).toHaveLength(2)
  })

  it('shows nothing for a resident that is turned off, and runs no check for it', async () => {
    vi.setSystemTime(FRIDAY(12))
    const run = vi.fn<RunCommand>(async () => '{"drafts": [{"iid": 1, "count": 1}], "total": 1}')
    const { service } = deskService(run, desk({ enabled: false }))
    service.start()
    expect(at(service.list(), 0).pending).toBeNull()
    expect(run).not.toHaveBeenCalled()
  })
})
