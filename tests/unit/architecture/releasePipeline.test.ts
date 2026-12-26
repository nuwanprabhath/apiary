import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { load } from 'js-yaml'
import { describe, expect, it } from 'vitest'
import { CHECKS, cleanEnv } from '../../../scripts/mac-local.mjs'
import { PART_STEPS } from '../../../scripts/mac-share.mjs'

interface Job { 'runs-on': string; needs?: string | string[]; if?: string; strategy?: { matrix?: { shard?: number[]; include?: { os?: string }[] } }; permissions?: Record<string, string>; uses?: string; with?: { runner?: string }; steps: { id?: string; name?: string; run?: string; env?: Record<string, string>; if?: string; with?: { name?: string } }[] }
const workflows = join(__dirname, '../../../.github/workflows')
const text = (name: string): string => readFileSync(join(workflows, name), 'utf8')
const jobs = (name: string): Record<string, Job> => (load(text(name)) as { jobs: Record<string, Job> }).jobs
const commands = (job: Job): string => job.steps.map((s) => s.run ?? '').join('\n')

/** A release repeats no check, so what CI runs on its commit is all that stands behind it. */
describe('the release pipeline', () => {
  const ci = jobs('ci.yml')
  const mac = jobs('mac.yml')
  const all = [...Object.values(ci), ...Object.values(mac)].map(commands).join('\n')

  it('CI runs every kind of check', () => {
    for (const check of ['pushed-commits-gate', 'npm run audit', 'npm run typecheck', 'npm run lint', 'npm run test:coverage', 'npm run test:component:coverage -- --merge-reports', 'with-display.sh npx playwright test', 'npm test']) expect(all).toContain(check)
  })

  it('every shard of a split suite runs, and both e2e projects on both systems', () => {
    expect(ci.component?.strategy?.matrix?.shard).toEqual([1, 2, 3, 4, 5])
    expect(commands(ci.component as Job)).toContain('--shard=${{ matrix.shard }}/5')
    expect(commands(mac.mac as Job)).toContain('--project=parallel')
    expect(commands(mac.mac as Job)).toContain('--project=serial')
    expect(ci['e2e-linux']?.strategy?.matrix?.include).toEqual([
      { part: '1 of 2', args: '--project=parallel --shard=1/2' },
      { part: '2 of 2', args: '--project=parallel --shard=2/2' },
      { part: 'serial', args: '--project=serial' },
    ])
  })

  it('the Mac that builds saves the installers first, then tests, and only then looks whether to go on', () => {
    const steps = (mac.mac as Job).steps
    const at = (what: string): number => steps.findIndex((s) => s.run?.includes(what) === true || s.with?.name === what)
    const saved = at('installers-macos')
    expect(saved).toBeGreaterThan(-1)
    expect(steps[saved]?.id).toBe('installers')
    for (const check of ['--project=serial', 'npm run lint:residents', 'npm test', 'mac-share.mjs rest']) {
      expect(at(check)).toBeGreaterThan(saved)
      expect(steps[at(check)]?.if).toBe("!cancelled() && steps.installers.outcome == 'success'")
    }
    expect(at('--project=parallel')).toBeGreaterThan(at('mac-share.mjs rest'))
  })

  it('what each Mac did is read from steps that exist, doing what they are read as', () => {
    const run = (name: string): string | undefined => mac.mac?.steps.find((s) => s.name === name)?.run
    expect(run(PART_STEPS.installers)).toContain('dist:mac:arm64')
    expect(run(PART_STEPS.e2e)).toContain('--project=parallel')
  })

  it('only the run on main that a passed candidate stands for skips a job, and a pull request the installers and the macOS checks', () => {
    const linux = "needs.gate.outputs.passed != 'true'"
    expect(Object.fromEntries(Object.entries(ci).map(([name, job]) => [name, job.if]))).toEqual({
      gate: undefined, lint: linux, test: linux, component: linux, 'component-coverage': undefined, 'e2e-linux': linux,
      'package-linux': `github.event_name == 'push' && ${linux}`,
    })
    expect(mac.mac?.if).toBe(linux)
  })

  it('asks for two macOS machines, each in a run of its own that can be cancelled: they can be scarce', () => {
    const asking = readdirSync(workflows).filter((name) => /^\s*uses: \.\/\.github\/workflows\/mac\.yml$/m.test(text(name)))
    expect(asking).toEqual(['mac-a.yml', 'mac-b.yml'])
    expect(Object.entries(mac).filter(([, job]) => job['runs-on'].startsWith('${{ inputs.runner')).map(([name]) => name)).toEqual(['mac'])
    // Two systems, so that one whose queue stands still does not hold both.
    const runners = asking.map((name) => jobs(name).share?.with?.runner)
    expect(runners).toEqual(['macos-15', 'macos-26'])
    expect(text('ci.yml')).not.toMatch(/os: macos|runs-on: macos/)
  })

  it("the maintainer's Mac runs every check GitHub's does, without what the shell exports", () => {
    const onGithub = (mac.mac as Job).steps.flatMap((s) => (/playwright test|npm test|lint:residents/.test(s.run ?? '') ? [s.run] : []))
    expect(CHECKS.map(([, command]) => command).sort()).toEqual(onGithub.sort())
    expect(cleanEnv({ HOME: '/h', PATH: '/bin', APIARY_X: '1', GIT_DIR: '/r', CLAUDECODE: '1', GH_TOKEN: 't' })).toEqual({ HOME: '/h', PATH: '/bin', LANG: 'en_US.UTF-8', SHELL: '/bin/bash', CI: '1' })
  })

  it('no workflow starts the virtual display itself, which would refuse an app that starts as another quits', () => {
    const own = readdirSync(workflows).filter((name) => /xvfb-run|\bXvfb\b/.test(text(name)))
    expect(own).toEqual([])
  })

  it('CI, which runs npm packages, sees no secret and no write token', () => {
    expect(text('ci.yml')).not.toMatch(/secrets\.|: write/)
    expect(text('selected-tests.yml')).not.toMatch(/secrets\.|: write/)
    expect(text('mac.yml')).not.toMatch(/secrets\./)
    const writers = Object.entries(mac).filter(([, job]) => Object.values(job.permissions ?? {}).includes('write'))
    expect(writers.map(([name]) => name)).toEqual(['spare'])
    expect(commands(mac.spare as Job)).not.toMatch(/\bnpm\b|\bnpx\b/)
    // The token is handed only to the steps that look at the other Mac, never to one that runs a package.
    expect(mac.mac?.steps.filter((s) => s.env?.GH_TOKEN !== undefined).every((s) => s.run?.startsWith('node scripts/mac-share.mjs') === true)).toBe(true)
  })

  it('the job with the signing key installs and builds nothing, and checks the files before it signs them', () => {
    const publish = jobs('release.yml')
    expect(Object.keys(publish)).toEqual(['publish'])
    const run = commands(publish.publish as Job)
    expect(run).not.toMatch(/\bnpm\b|\bnpx\b/)
    expect(run.indexOf('release-artifacts.mjs find')).toBeGreaterThan(-1)
    expect(run.indexOf('release-artifacts.mjs check')).toBeGreaterThan(run.indexOf('release-artifacts.mjs find'))
    expect(run.indexOf('release-artifacts.mjs fetch')).toBeGreaterThan(run.indexOf('release-artifacts.mjs find'))
    expect(run.indexOf('release-artifacts.mjs check')).toBeGreaterThan(run.indexOf('release-artifacts.mjs fetch'))
    expect(run.indexOf('sign-release.mjs')).toBeGreaterThan(run.indexOf('release-artifacts.mjs check'))
  })
})
