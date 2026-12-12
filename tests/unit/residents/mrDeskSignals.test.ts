import { describe, expect, it, vi } from 'vitest'
import { builtinKinds } from '../../../src/main/residents/kinds'
import { nodeKindFiles } from '../../../src/main/residents/kinds/kindHost'
import { subcommandsFromHelp } from '../../../src/main/residents/kinds/cliTools'
import { runKindSignals } from '../../../src/main/residents/kindSignals'

const kind = builtinKinds({
  resourceDir: (id) => `/res/residents/${id}`,
  searchPath: () => '/usr/bin:/bin',
  files: nodeKindFiles,
  exec: async () => '',
}).find((k) => k.id === 'mr-desk')

describe('MR desk signals', () => {
  it('declares the command that prints them', () => {
    expect(kind?.signals?.argv).toEqual(['{bin:mra}', 'signals', '--json'])
  })

  it('lists signals among the subcommands mra --help shows', () => {
    expect(subcommandsFromHelp('usage: mra\n  {poll,signals,drafts}\n')).toContain('signals')
  })

  it('runs the argv once and hands stdout to the listener', async () => {
    const run = vi.fn(async () => '{"signals":[]}')
    const emit = vi.fn()
    await runKindSignals('r1', ['{bin:mra}', 'signals', '--json'], run, emit)
    expect(run).toHaveBeenCalledTimes(1)
    expect(emit).toHaveBeenCalledWith('r1', '{"signals":[]}')
  })

  it('tells no one when the command fails', async () => {
    const emit = vi.fn()
    await runKindSignals('r1', ['x'], async () => { throw new Error('boom') }, emit)
    expect(emit).not.toHaveBeenCalled()
  })
})
