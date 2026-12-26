import { describe, expect, it, vi } from 'vitest'
import { PROVIDER_IDS } from '@shared/domain/ids'
import { PROVIDERS } from '@shared/providers'
import { FAKE_PROVIDER_SETTINGS } from '../../fixtures/fakeProviders'
import {
  checkFakePrograms, launchProviders, parseProcessTable, settingsProgramProblems, startedProgramProblems, type ProcessRow,
} from '../../e2e/providerPrograms'

/**
 * The one check that no e2e run reaches a real provider program. The harness writes the fakes into
 * every launch's settings, and it checks the process tree of the app before it closes: a program
 * started under the app that is not a fake fails the spec that started it.
 */

const APP = 100
const FAKE_AGY = FAKE_PROVIDER_SETTINGS.antigravity.binary
const REAL_AGY = '/opt/homebrew/bin/agy'

/** What `spawnLoginShell` runs for an ACP chat: the shell that removes variables, then becomes the program. */
const acpLauncher = (binary: string): string => `/bin/sh -c unset -v APIARY_NONE; shift; exec "$@" apiary ${binary} acp`

describe('the settings a spec launches with name only the fake programs', () => {
  it('the harness default names the fakes and no other program', () => {
    expect(settingsProgramProblems(FAKE_PROVIDER_SETTINGS)).toEqual([])
  })

  it('a path to a real agy is a problem, and the message names the provider and the path', () => {
    const problems = settingsProgramProblems({
      ...FAKE_PROVIDER_SETTINGS,
      antigravity: { ...FAKE_PROVIDER_SETTINGS.antigravity, binary: REAL_AGY },
    })
    expect(problems).toHaveLength(1)
    expect(problems[0]).toContain('antigravity would start /opt/homebrew/bin/agy')
  })

  it('a bare name is a problem too, since it would be looked up on PATH', () => {
    const problems = settingsProgramProblems({
      ...FAKE_PROVIDER_SETTINGS,
      antigravity: { ...FAKE_PROVIDER_SETTINGS.antigravity, binary: 'agy' },
    })
    expect(problems).toHaveLength(1)
  })

  it('the fake of another provider is not this provider\'s fake', () => {
    const problems = settingsProgramProblems({
      ...FAKE_PROVIDER_SETTINGS,
      antigravity: { ...FAKE_PROVIDER_SETTINGS.antigravity, binary: FAKE_PROVIDER_SETTINGS.codex.binary },
    })
    expect(problems).toHaveLength(1)
  })

  it('no program at all is fine: the provider is not found and nothing starts', () => {
    const problems = settingsProgramProblems({
      ...FAKE_PROVIDER_SETTINGS,
      antigravity: { ...FAKE_PROVIDER_SETTINGS.antigravity, binary: null },
    })
    expect(problems).toEqual([])
  })

  it('a launch keeps its own claude over whatever the spec seeds, so no spec falls back to the real one', () => {
    const on = { ...FAKE_PROVIDER_SETTINGS, antigravity: { ...FAKE_PROVIDER_SETTINGS.antigravity, enabled: true } }
    const launched = launchProviders('/tmp/stand-in', on)
    expect(launched).toEqual({ ...on, claude: { ...on.claude, binary: '/tmp/stand-in' } })
    expect(settingsProgramProblems(launched)).toEqual([])
    expect(launchProviders('/tmp/stand-in', undefined).antigravity).toEqual(FAKE_PROVIDER_SETTINGS.antigravity)
    expect(launchProviders(null, undefined)).toEqual(FAKE_PROVIDER_SETTINGS)
  })

  it('a provider the harness does not know may name no program', () => {
    const problems = settingsProgramProblems({ ...FAKE_PROVIDER_SETTINGS, somewhere: { binary: REAL_AGY } })
    expect(problems).toHaveLength(1)
  })
})

describe('the processes under the app name only the fake programs', () => {
  it('an agy started through the ACP launcher with a real path is a problem', () => {
    const rows: ProcessRow[] = [{ pid: 101, ppid: APP, args: acpLauncher(REAL_AGY) }]
    const problems = startedProgramProblems(rows, APP)
    expect(problems).toHaveLength(1)
    expect(problems[0]).toContain('/opt/homebrew/bin/agy')
  })

  it.each(PROVIDER_IDS.filter((id) => id !== 'claude'))('knows the program of %s from the provider table', (id) => {
    const rows: ProcessRow[] = [{ pid: 101, ppid: APP, args: `/usr/local/bin/${PROVIDERS[id].text.command} serve` }]
    expect(startedProgramProblems(rows, APP)).toHaveLength(1)
  })

  it('the same launcher with the fake is fine', () => {
    const rows: ProcessRow[] = [{ pid: 101, ppid: APP, args: acpLauncher(FAKE_AGY) }]
    expect(startedProgramProblems(rows, APP)).toEqual([])
  })

  it('after the launcher execs the fake, the process runs the fake script and is fine', () => {
    const rows: ProcessRow[] = [{ pid: 101, ppid: APP, args: `node ${FAKE_AGY} acp` }]
    expect(startedProgramProblems(rows, APP)).toEqual([])
  })

  it('a real agy that the app did not start is not this run\'s problem', () => {
    const rows: ProcessRow[] = [{ pid: 300, ppid: 1, args: `${REAL_AGY} acp` }]
    expect(startedProgramProblems(rows, APP)).toEqual([])
  })

  it('a grandchild of the app is checked too', () => {
    const rows: ProcessRow[] = [
      { pid: 101, ppid: APP, args: '/bin/zsh -l' },
      { pid: 102, ppid: 101, args: `${REAL_AGY} acp` },
    ]
    expect(startedProgramProblems(rows, APP)).toHaveLength(1)
  })

  it('other children of the app are not checked', () => {
    const rows: ProcessRow[] = [
      { pid: 101, ppid: APP, args: '/bin/zsh -l' },
      { pid: 102, ppid: APP, args: '/Applications/Electron.app/Contents/Frameworks/Helper --type=utility' },
    ]
    expect(startedProgramProblems(rows, APP)).toEqual([])
  })

  it('parses the output of ps into rows', () => {
    const text = [`  ${APP}     1 /Applications/Electron.app/Contents/MacOS/Electron out/main`, `  101   ${APP} ${acpLauncher(REAL_AGY)}`, ''].join('\n')
    expect(parseProcessTable(text)).toEqual([
      { pid: APP, ppid: 1, args: '/Applications/Electron.app/Contents/MacOS/Electron out/main' },
      { pid: 101, ppid: APP, args: acpLauncher(REAL_AGY) },
    ])
  })
})

describe('the one check', () => {
  it('passes for the fakes, and throws naming every problem when a path is wrong', () => {
    expect(() => checkFakePrograms(FAKE_PROVIDER_SETTINGS)).not.toThrow()
    expect(() => checkFakePrograms({ ...FAKE_PROVIDER_SETTINGS, antigravity: { binary: REAL_AGY } })).toThrow(/would start \/opt\/homebrew\/bin\/agy/)
  })

  it('lets a real agy through only when a person asked for one', () => {
    vi.stubEnv('APIARY_LIVE_AGY', '1')
    expect(() => checkFakePrograms({ ...FAKE_PROVIDER_SETTINGS, antigravity: { binary: REAL_AGY } })).not.toThrow()
    vi.unstubAllEnvs()
  })

  it('also throws for a program started under the app that is not the fake', () => {
    const started = { root: APP, rows: [{ pid: 101, ppid: APP, args: acpLauncher(REAL_AGY) }] }
    expect(() => checkFakePrograms(FAKE_PROVIDER_SETTINGS, started)).toThrow(/pid 101 runs .*\/opt\/homebrew\/bin\/agy/)
  })
})
