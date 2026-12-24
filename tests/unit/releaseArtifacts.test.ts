import { createHash } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import type { Job } from '../../scripts/mac-share.mjs'
import { hasInstallers, isReleasable, macVerdict, problems, recordText, recordedFeed } from '../../scripts/release-artifacts.mjs'

const SHA = '334387d5c0ffee00000000000000000000000000'
const REPO = 'owner/apiary'
const passed = {
  path: '.github/workflows/ci.yml', event: 'push', head_sha: SHA, head_branch: 'release/1.2.3',
  status: 'completed', conclusion: 'success', head_repository: { full_name: REPO },
}

describe('the CI run a release takes its installers from', () => {
  it('is one that passed on the tagged commit, on main or a release branch', () => {
    expect(isReleasable(passed, SHA, REPO)).toBe(true)
    expect(isReleasable({ ...passed, head_branch: 'main' }, SHA, REPO)).toBe(true)
  })

  it.each([
    ['another commit', { head_sha: SHA.replace('3', '4') }],
    ['a pull request, which anyone can open', { event: 'pull_request' }],
    ['a fork', { head_repository: { full_name: 'someone/apiary' } }],
    ['a repository that is gone', { head_repository: null }],
    ['another branch', { head_branch: 'feature/release/x' }],
    ['another workflow', { path: '.github/workflows/lab.yml' }],
    ['a run still going', { status: 'in_progress', conclusion: null }],
    ['a failed run', { conclusion: 'failure' }],
  ])('is never one from %s', (_what, change) => {
    expect(isReleasable({ ...passed, ...change }, SHA, REPO)).toBe(false)
  })

  it('still holds the installers of its system', () => {
    const linux = [{ name: 'installers-linux', expired: false }, { name: 'coverage', expired: false }]
    expect(hasInstallers(linux, 'linux')).toBe(true)
    expect(hasInstallers(linux, 'macos')).toBe(false)
    expect(hasInstallers(linux.map((a) => ({ ...a, expired: true })), 'linux')).toBe(false)
  })
})

describe('the macOS half of a commit', () => {
  const mac = (conclusion: string | null, steps: Record<string, string>): Job => ({
    name: 'share / mac', status: conclusion === null ? 'in_progress' : 'completed', conclusion,
    steps: [{ name: 'Set up job', status: 'completed', conclusion: 'success' }, ...Object.entries(steps).map(([name, c]) => ({ name, status: 'completed', conclusion: c }))],
  })
  const E2E = 'The e2e specs in parallel'
  const run = (id: number, job: Job, status = 'completed'): { id: number; status: string; jobs: Job[] } => ({ id, status, jobs: [{ name: 'share / gate', status: 'completed', conclusion: 'success' }, job] })
  const waits: Job = { name: 'share / mac', status: 'queued', conclusion: null, steps: [] }
  const never: Job = { name: 'share / mac', status: 'completed', conclusion: 'cancelled', steps: [] }

  it('passes with one part on each Mac, naming the run with the installers', () => {
    const verdict = macVerdict([run(1, mac('success', { Package: 'skipped', [E2E]: 'success' })), run(2, mac('success', { Package: 'success', [E2E]: 'skipped' }))])
    expect(verdict).toEqual({ state: 'passed', run: 2 })
  })

  it('passes with both parts on one Mac, while the other still waits or was cancelled', () => {
    const all = run(1, mac('success', { Package: 'success', [E2E]: 'success' }))
    expect(macVerdict([all, run(2, waits, 'queued')])).toEqual({ state: 'passed', run: 1 })
    expect(macVerdict([all, run(2, never)])).toEqual({ state: 'passed', run: 1 })
  })

  it('never passes with a part missing, and waits while a Mac can still do it', () => {
    const built = run(1, mac('success', { Package: 'success', [E2E]: 'skipped' }))
    expect(macVerdict([])).toEqual({ state: 'waiting' })
    expect(macVerdict([built])).toEqual({ state: 'waiting' })
    expect(macVerdict([built, run(2, waits, 'queued')])).toEqual({ state: 'waiting' })
    expect(macVerdict([built, run(2, never)])).toEqual({ state: 'failed', runs: [2], onMac: false })
    expect(macVerdict([run(1, never), run(2, waits, 'queued')])).toEqual({ state: 'waiting' })
    expect(macVerdict([run(1, never), run(2, never)])).toEqual({ state: 'failed', runs: [1, 2], onMac: false })
  })

  it('a failure on either Mac refuses the commit, even when the other did everything', () => {
    const all = run(1, mac('success', { Package: 'success', [E2E]: 'success' }))
    expect(macVerdict([all, run(2, mac('failure', { Package: 'skipped', [E2E]: 'failure' }))])).toEqual({ state: 'failed', runs: [2], onMac: true })
    // A Mac sent away because another finished first is not a check that failed.
    expect(macVerdict([run(1, never), run(2, mac('cancelled', { Package: 'success', [E2E]: 'cancelled' }))])).toEqual({ state: 'failed', runs: [2], onMac: false })
    expect(macVerdict([all, run(2, mac(null, {}), 'in_progress')])).toEqual({ state: 'waiting' })
  })
})

describe("the maintainer's Mac's record that it passed a commit", () => {
  const FEED = 'ab'.repeat(32)
  const made = { context: 'mac-local', state: 'success', description: recordText(FEED), creator: { login: 'owner' } }

  it('names the feed its installers are checked against, and fits where GitHub keeps it', () => {
    expect(recordedFeed([{ ...made, context: 'other' }, made], 'owner')).toBe(FEED)
    expect(recordText(FEED).length).toBeLessThanOrEqual(140)
  })

  it.each([
    ["a workflow's token", { creator: { login: 'github-actions[bot]' } }],
    ['nobody', { creator: null }],
    ['a failure', { state: 'failure' }],
    ['another check', { context: 'mac-other' }],
    ['no checksum', { description: 'built and passed' }],
    ['another text', { description: `passed ${FEED}` }],
  ])('counts for nothing when it is from or of %s', (_what, change) => {
    expect(recordedFeed([{ ...made, ...change }], 'owner')).toBeNull()
  })

  it('is replaced by a newer one', () => {
    expect(recordedFeed([{ ...made, state: 'failure' }, made], 'owner')).toBeNull()
    expect(recordedFeed([], 'owner')).toBeNull()
  })
})

describe('the downloaded files', () => {
  const sha512 = (b: Buffer): string => createHash('sha512').update(b).digest('base64')
  function release(version = '1.2.3'): Map<string, Buffer> {
    const files = new Map<string, Buffer>()
    const feed = (name: string, installers: string[]): void => {
      for (const i of installers) files.set(i, Buffer.from(`bytes of ${i}`))
      const entries = installers.map((i) => `  - url: ${i}\n    sha512: ${sha512(Buffer.from(`bytes of ${i}`))}\n    size: 1\n`).join('')
      files.set(name, Buffer.from(`version: ${version}\nfiles:\n${entries}path: ${String(installers[0])}\n`))
    }
    feed('latest-mac.yml', ['A-mac.zip', 'A.dmg'])
    feed('latest-linux.yml', ['A.AppImage', 'a.deb'])
    return files
  }

  it('go out when each is the file its feed names', () => {
    expect(problems(release(), '1.2.3')).toEqual([])
  })

  it('are refused when built for another version', () => {
    expect(problems(release('1.2.2'), '1.2.3')).toEqual(['latest-mac.yml is for version 1.2.2, not 1.2.3', 'latest-linux.yml is for version 1.2.2, not 1.2.3'])
  })

  it('are refused when one was changed, is missing, or is named by no feed', () => {
    expect(problems(release().set('A.dmg', Buffer.from('other')), '1.2.3')).toEqual(['A.dmg is not the file latest-mac.yml names'])
    const missing = release()
    missing.delete('a.deb')
    expect(problems(missing, '1.2.3')).toEqual(['latest-linux.yml names a.deb, which is missing', 'no .deb'])
    expect(problems(release().set('extra.sh', Buffer.from('')), '1.2.3')).toEqual(['extra.sh is in no feed'])
  })

  it('are refused without a feed, or with one that names nothing', () => {
    const files = release()
    files.delete('latest-mac.yml')
    expect(problems(files, '1.2.3')).toContain('latest-mac.yml is missing')
    expect(problems(release().set('latest-linux.yml', Buffer.from('version: 1.2.3\nfiles: []\n')), '1.2.3')).toContain('latest-linux.yml names no file')
  })
})
