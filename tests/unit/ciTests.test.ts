import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { DONE_PARTS, partsWanted } from '../../.claude/hooks/doneParts.mjs'
import { logTail, messageFor, planJobs, selectionIn } from '../../scripts/ci-tests.mjs'

const names = (items: string[]): string[] => planJobs(items).map((job) => job.name)
const only = (items: string[]): string => {
  const jobs = planJobs(items)
  expect(jobs).toHaveLength(1)
  return jobs.flatMap((job) => job.commands).map((c) => c.join(' ')).join('; ')
}

describe('chosen checks on GitHub', () => {
  it('runs a test file in the suite its folder belongs to, on a machine that has what it needs', () => {
    expect(only(['tests/unit/ciTests.test.ts'])).toBe('npm run test:unit -- tests/unit/ciTests.test.ts')
    expect(only(['tests/integration/prePush.test.ts'])).toBe('npm run test:integration -- tests/integration/prePush.test.ts')
    expect(planJobs(['tests/component/motion.test.tsx'])).toEqual([{ name: 'component files', needs: 'browser', commands: [['npm', 'run', 'test:component', '--', 'tests/component/motion.test.tsx']] }])
  })

  it('puts the files of one suite together, and each suite on its own machine', () => {
    expect(names(['tests/unit/ciTests.test.ts', 'tests/unit/schedule', 'tests/component/motion.test.tsx', 'typecheck'])).toEqual(['typecheck', 'unit files', 'component files'])
  })

  it('runs the serial tests of a spec too, on a machine of their own', () => {
    expect(names(['tests/e2e/providers.spec.ts'])).toEqual(['e2e files'])
    expect(names(['tests/e2e'])).toEqual(['e2e files', 'e2e serial files'])
  })

  it('keeps the screenshots of the UI scenarios it is given by name, and of nothing else', () => {
    const jobs = planJobs(['tests/component/ui/longText.ui.test.tsx', 'tests/component/motion.test.tsx', 'component'])
    expect(jobs.filter((job) => job.shots === true)).toEqual([{
      name: 'UI scenarios', needs: 'browser', shots: true, commands: [['npm', 'run', 'test:component', '--', 'tests/component/ui/longText.ui.test.tsx']],
    }])
    expect(names(['tests/component/ui'])).toEqual(['UI scenarios'])
    const workflow = readFileSync('.github/workflows/selected-tests.yml', 'utf8')
    expect(workflow).toContain("APIARY_UI_SHOTS: ${{ matrix.job.shots && '1' || '0' }}")
    expect(workflow).toMatch(/if: always\(\) && matrix\.job\.shots\n[\s\S]*name: ui-shots-[\s\S]*path: ui-review\/shots/)
  })

  it('lint is every step of `npm run lint`, the slow ones side by side', () => {
    const { scripts } = JSON.parse(readFileSync('package.json', 'utf8')) as { scripts: { lint: string } }
    const jobs = planJobs(['lint'])
    expect(jobs.flatMap((job) => job.commands).map((c) => c.join(' ')).sort()).toEqual(scripts.lint.split(' && ').sort())
    expect(jobs.length).toBeGreaterThan(1)
  })

  it('the definition of done is every part of the Stop hook, each on its own machine', () => {
    const hook = readFileSync('.claude/hooks/definition-of-done.mjs', 'utf8')
    const checked = [...hook.matchAll(/wants\('(\w+)'\)/g)].map((m) => m[1])
    expect(new Set(checked)).toEqual(new Set(Object.keys(DONE_PARTS)))
    const asked = planJobs(['done']).flatMap((job) => job.commands).map((c) => c.slice(2))
    expect(new Set(asked.map(([part]) => part))).toEqual(new Set(Object.keys(DONE_PARTS).map((part) => `--parts=${part}`)))
    const shares = asked.filter(([part]) => part === '--parts=ui').map(([, share]) => share)
    expect(shares).toEqual(shares.map((_, i) => `--shard=${String(i + 1)}/${String(shares.length)}`))
    expect(hook).toContain('...uiShare')
  })

  it('the hook checks every part unless some are named, and refuses a name it does not have', () => {
    expect(Object.keys(DONE_PARTS).every(partsWanted(['node', 'hook']))).toBe(true)
    const wants = partsWanted(['node', 'hook', '--parts=lint,red'])
    expect(Object.keys(DONE_PARTS).filter(wants)).toEqual(['lint', 'red'])
    expect(() => partsWanted(['node', 'hook', '--parts=lnt'])).toThrow('no such part: lnt')
  })

  it('"all" is every suite once, however it is asked', () => {
    const all = names(['all', 'lint', 'unit'])
    expect(all).toEqual([...new Set(all)])
    for (const suite of ['typecheck', 'lint:js', 'unit', 'integration', 'component 5 of 5', 'e2e 2 of 2', 'e2e serial']) expect(all).toContain(suite)
  })

  it.each([
    ['tests/remote/tailnet.test.ts', /cannot run/], ['tests/agy-compat', /cannot run/], ['tests/unit/../../package.json', /cannot run/],
    ['src/main/index.ts', /cannot run/], ['tests/unit/x.test.ts; rm -rf .', /cannot run/], ['tests/unit/none.test.ts', /no such test/],
  ])('refuses %s in words', (item, why) => {
    expect(() => planJobs([item])).toThrow(why)
  })

  it('builds the installers as CI does, only when they are asked for', () => {
    const ci = readFileSync('.github/workflows/ci.yml', 'utf8')
    const steps = planJobs(['installers']).flatMap((job) => job.commands).map((c) => c.join(' '))
    expect(steps.length).toBeGreaterThan(0)
    for (const step of steps) expect(ci).toContain(`run: ${step}\n`)
    expect(names(['all'])).not.toContain('installers')
  })

  it('refuses to run nothing, which would pass', () => {
    expect(() => planJobs([])).toThrow('nothing to run')
  })

  it('reads back what the commit message asks for, and refuses a commit that asks for nothing', () => {
    const selection = { items: ['lint', 'tests/unit/ciTests.test.ts'], base: 'a'.repeat(40) }
    expect(selectionIn(messageFor(selection))).toEqual(selection)
    expect(() => selectionIn('fix: something')).toThrow(/names no checks/)
  })

  it('shows what the failing step printed, not the set-up before it or the clean-up after it', () => {
    const at = '2026-12-26T04:00:00.1234567Z '
    const log = [
      `${at}##[group]Run npm ci`, `${at}##[endgroup]`, `${at}added 741 packages`,
      `${at}##[group]Run node scripts/ci-tests.mjs --job`, `${at}env:`, `${at}##[endgroup]`,
      `${at}first`, `${at}\u001b[31m× a test\u001b[39m`, `${at}AssertionError`, at,
      `${at}##[error]Process completed with exit code 1.`, `${at}Post job cleanup.`,
    ].join('\n')
    expect(logTail(log)).toBe('first\n× a test\nAssertionError')
    expect(logTail(log, 2)).toBe('× a test\nAssertionError')
  })
})
