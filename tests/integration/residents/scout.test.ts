import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import type { ResidentConfig } from '@shared/domain/residents'
import { resolveResourcesDir } from '../../../src/main/app/resourcesDir'
import { createExec } from '../../../src/main/exec/run'
import { at } from '../../contract/must'
import { builtinKinds, kindLookup, newResident, type ResidentKind } from '../../../src/main/residents/kinds'
import { nodeKindFiles } from '../../../src/main/residents/kinds/kindHost'
import { searchPathFrom } from '../../../src/main/exec/toolPath'
import { subcommandsFromHelp, subcommandsIn } from '../../../src/main/residents/kinds/cliTools'
import { ResidentService, type ResidentSettings } from '../../../src/main/residents/residentService'

const repoRoot = resolve(__dirname, '../../..')
const tkaDir = join(resolveResourcesDir({ packaged: false, resourcesPath: '', appPath: repoRoot }), 'residents', 'tka')
const exec = createExec({ timeoutMs: 120_000, env: { PYTHONDONTWRITEBYTECODE: '1' } })
const hasPython = await exec('python3', ['--version'], repoRoot).then(() => true, () => false)
const deps = { resourceDir: () => tkaDir, exec, searchPath: () => searchPathFrom(process.env.PATH), files: nodeKindFiles }
const scoutKind = (): ResidentKind => builtinKinds(deps).find((k) => k.id === 'scout') ?? (() => { throw new Error('no scout') })()

let dir: string
let services: ResidentService[] = []
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'apiary-scout-')) })
afterEach(async () => {
  for (const s of services) await s.dispose()
  services = []
  rmSync(dir, { recursive: true, force: true })
})

describe('the bundled tka', () => {
  it('is found in development under <repo>/resources/residents/tka, with its prompt, subagents and licence', () => {
    for (const file of ['bin/tka', 'RESIDENT.md', 'LICENSE', 'README.md', 'prompts/judge.md', 'prompts/check.md', 'prompts/updates.md',
      'agents/tka-judge.md', 'agents/tka-check.md', 'agents/tka-updates.md']) {
      expect([file, existsSync(join(tkaDir, file))]).toEqual([file, true])
    }
  })
})

const PYTHON_TESTS = { timeout: 60_000 }
describe.runIf(hasPython)('the bundled tka, run (needs python3)', PYTHON_TESTS, () => {
  it('passes its own Python tests', async () => {
    await expect(exec('python3', ['-m', 'unittest', 'discover', '-s', 'tests', '-t', '.'], tkaDir)).resolves.toBeDefined()
  })

  it('has every subcommand the prompt names, through the wrapper the kind writes', async () => {
    const kind = scoutKind()
    await kind.prepare?.({ ...newResident(kind, new Set()), options: { project: 'g/p', repoPath: dir } }, dir)
    const help = await exec(join(dir, 'bin', 'tka'), ['--help'], '/')
    const have = new Set(subcommandsFromHelp(help))
    expect(subcommandsIn(kind.systemPrompt('Scout'), 'tka').filter((s) => !have.has(s))).toEqual([])
    expect(kind.setup({ ...newResident(kind, new Set()), options: { project: 'g/p', repoPath: dir } }) ?? '').not.toMatch(/tka is missing/)
  })

  it('"What\'s for me" and the badge\'s check read its own state with no GitLab call', async () => {
    const config: ResidentConfig = { ...newResident(scoutKind(), new Set()), enabled: true, options: { project: 'g/p', repoPath: dir } }
    let list = [config]
    const settings: ResidentSettings = { get: () => list, set: (l) => { list = l }, onChange: () => () => {} }
    const service = new ResidentService({
      settings, root: join(dir, 'residents'), knowledge: null, digest: null, usagePercent: () => null, weeklyUsagePercent: () => null,
      claudeBin: () => 'claude', launchEnv: () => ({}),
      tools: { session: () => null, openSession: () => {}, openTabs: () => [], focusedWindow: () => null },
      onChanged: () => {}, onMessage: () => {}, version: '0.0.0',
      kindOf: kindLookup(deps),
    })
    services.push(service)
    service.start()
    await service.quickAction('scout', 'for-you')
    expect(service.history('scout').at(-1)?.text).toBe('Nothing waiting for you.')
    await service.quickAction('scout', 'seen-all')
    expect(service.history('scout').at(-1)?.text).toBe('Nothing was highlighted.')
    expect(at(service.list(), 0).pending).toBeNull()

    // What Settings → Privacy reaches: the retention prune, the export and the erase, on the real tka.
    await expect(service.programData.pruneOlderThanDays(30)).resolves.toBe(0)
    const exported = await service.programData.exportOf('scout')
    expect(exported?.file).toBe('tka.json')
    expect(JSON.parse(exported?.text ?? '{}')).toMatchObject({ tickets: [], comments: [], updates_for_you: [] })
    const state = join(dir, 'residents', 'scout', 'tka', 'state')
    expect(existsSync(join(state, 'tka.db'))).toBe(true)
    await service.programData.erase('scout')
    expect(existsSync(join(state, 'tka.db'))).toBe(false)
    expect(service.programData.dirsOf('scout')).toEqual([state])
  })
})
