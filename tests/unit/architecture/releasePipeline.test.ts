import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { load } from 'js-yaml'
import { describe, expect, it } from 'vitest'

interface Job { 'runs-on': string; needs?: string | string[]; if?: string; strategy?: { matrix?: { shard?: number[]; include?: { os?: string }[] } }; steps: { id?: string; run?: string; if?: string; with?: { name?: string } }[] }
const workflows = join(__dirname, '../../../.github/workflows')
const text = (name: string): string => readFileSync(join(workflows, name), 'utf8')
const jobs = (name: string): Record<string, Job> => (load(text(name)) as { jobs: Record<string, Job> }).jobs
const commands = (job: Job): string => job.steps.map((s) => s.run ?? '').join('\n')

/** A release repeats no check, so what CI runs on its commit is all that stands behind it. */
describe('the release pipeline', () => {
  const ci = jobs('ci.yml')
  const all = Object.values(ci).map(commands).join('\n')

  it('CI runs every kind of check', () => {
    for (const check of ['pushed-commits-gate', 'npm run audit', 'npm run typecheck', 'npm run lint', 'npm run test:coverage', 'npm run test:component:coverage -- --merge-reports', 'with-display.sh npx playwright test', 'npm test']) expect(all).toContain(check)
  })

  it('every shard of a split suite runs, and both e2e projects on both systems', () => {
    expect(ci.component?.strategy?.matrix?.shard).toEqual([1, 2, 3, 4, 5])
    expect(commands(ci.component as Job)).toContain('--shard=${{ matrix.shard }}/5')
    expect(commands(ci['e2e-macos'] as Job)).toMatch(/--project=parallel$/m)
    expect(commands(ci.package as Job)).toContain('--project=serial')
    expect(ci['e2e-linux']?.strategy?.matrix?.include).toEqual([
      { part: '1 of 2', args: '--project=parallel --shard=1/2' },
      { part: '2 of 2', args: '--project=parallel --shard=2/2' },
      { part: 'serial', args: '--project=serial' },
    ])
  })

  it('the Mac that builds saves the installers first, then runs the unit tests and the serial specs', () => {
    const steps = (ci.package as Job).steps
    const at = (what: string): number => steps.findIndex((s) => s.run?.includes(what) === true || s.with?.name === what)
    const saved = at('installers-${{ matrix.system }}')
    expect(saved).toBeGreaterThan(-1)
    expect(steps[saved]?.id).toBe('installers')
    for (const check of ['--project=serial', 'npm run lint:residents', 'npm test']) {
      expect(at(check)).toBeGreaterThan(saved)
      expect(steps[at(check)]?.if).toBe("runner.os == 'macOS' && !cancelled() && steps.installers.outcome == 'success'")
    }
  })

  it('only the run on main that a passed candidate stands for skips a job, and a pull request the macOS ones', () => {
    const linux = "needs.gate.outputs.passed != 'true'"
    const release = `github.event_name == 'push' && ${linux}`
    expect(Object.fromEntries(Object.entries(ci).map(([name, job]) => [name, job.if]))).toEqual({
      gate: undefined, lint: linux, test: linux, component: linux, 'component-coverage': undefined, 'e2e-linux': linux,
      'e2e-macos': release, package: release,
    })
  })

  it('asks for two macOS machines: a release waits for every one, and they can be scarce', () => {
    const count = Object.values(ci).reduce((n, job) => {
      const include = job.strategy?.matrix?.include?.filter((i) => i.os?.startsWith('macos')).length ?? 0
      return n + (job['runs-on'].startsWith('macos') ? job.strategy?.matrix?.shard?.length ?? 1 : include)
    }, 0)
    expect(count).toBe(2)
  })

  it('no workflow starts the virtual display itself, which would refuse an app that starts as another quits', () => {
    const own = readdirSync(workflows).filter((name) => /xvfb-run|\bXvfb\b/.test(text(name)))
    expect(own).toEqual([])
  })

  it('CI, which runs npm packages, sees no secret and no write token', () => {
    expect(text('ci.yml')).not.toMatch(/secrets\.|: write/)
  })

  it('the job with the signing key installs and builds nothing, and checks the files before it signs them', () => {
    const publish = jobs('release.yml')
    expect(Object.keys(publish)).toEqual(['publish'])
    const run = commands(publish.publish as Job)
    expect(run).not.toMatch(/\bnpm\b|\bnpx\b/)
    expect(run.indexOf('release-artifacts.mjs find')).toBeGreaterThan(-1)
    expect(run.indexOf('release-artifacts.mjs check')).toBeGreaterThan(run.indexOf('release-artifacts.mjs find'))
    expect(run.indexOf('sign-release.mjs')).toBeGreaterThan(run.indexOf('release-artifacts.mjs check'))
  })
})
