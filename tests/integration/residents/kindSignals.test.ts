import { describe, expect, it, vi } from 'vitest'
import { MR_DESK_KIND } from '@shared/domain/residents'
import type { ResidentConfig } from '@shared/domain/residents'
import type { RunCommand } from '../../../src/main/residents/quickActionCommand'
import { at } from '../../contract/must'
import { FRIDAY, build, children, regent } from './support'

const desk = (): ResidentConfig => regent({ id: 'desk', kind: MR_DESK_KIND, name: 'MR Desk' })
const SIGNALS = ['{bin:mra}', 'signals', '--json']
const isSignals = (argv: string[]): boolean => argv.at(-2) === 'signals'
const endTurn = (): void => { at(children, 0).stdout.write(`${JSON.stringify({ type: 'result', subtype: 'success', result: 'done' })}\n`) }

function deskWith(setup: () => string | null) {
  const runs: string[][] = []
  const run: RunCommand = (argv) => { runs.push(argv); return Promise.resolve(isSignals(argv) ? '{"signals":[]}' : '{"drafts": [], "total": 0}') }
  const built = build([desk()], { kinds: { setup, prepare: undefined, env: () => ({}), systemPrompt: () => 'desk', signals: { argv: SIGNALS } }, run })
  const heard: [string, string][] = []
  built.service.onKindSignals((id, stdout) => { heard.push([id, stdout]) })
  return { ...built, runs, heard, signalRuns: (): number => runs.filter(isSignals).length }
}

describe('a kind with signals', () => {
  it('runs the command once when a cycle turn ends and hands its stdout to the listeners', async () => {
    vi.setSystemTime(FRIDAY(12))
    const { service, heard, signalRuns } = deskWith(() => null)
    service.start()
    await service.quickAction('desk', 'cycle')
    await vi.waitFor(() => { expect(children).toHaveLength(1) })
    expect(signalRuns()).toBe(0)
    endTurn()
    await vi.waitFor(() => { expect(heard).toEqual([['desk', '{"signals":[]}']]) })
    expect(signalRuns()).toBe(1)
  })

  it('does not run it when a turn the user started ends', async () => {
    vi.setSystemTime(FRIDAY(12))
    const { service, heard, signalRuns } = deskWith(() => null)
    service.start()
    await service.send('desk', 'hello')
    await vi.waitFor(() => { expect(children).toHaveLength(1) })
    endTurn()
    await vi.waitFor(() => { expect(service.history('desk').at(-1)?.text).toBe('done') })
    await vi.advanceTimersByTimeAsync(1000)
    expect(signalRuns()).toBe(0)
    expect(heard).toEqual([])
  })

  it('does not run it while the kind reports something missing', async () => {
    vi.setSystemTime(FRIDAY(12))
    let missing: string | null = null
    const { service, heard, signalRuns } = deskWith(() => missing)
    service.start()
    await service.quickAction('desk', 'cycle')
    await vi.waitFor(() => { expect(children).toHaveLength(1) })
    missing = 'Set the GitLab project in Settings'
    endTurn()
    await vi.waitFor(() => { expect(service.history('desk').at(-1)?.text).toBe('done') })
    await vi.advanceTimersByTimeAsync(1000)
    expect(signalRuns()).toBe(0)
    expect(heard).toEqual([])
  })
})
