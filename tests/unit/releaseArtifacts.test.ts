import { createHash } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { hasInstallers, isReleasable, problems } from '../../scripts/release-artifacts.mjs'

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

  it('still holds the installers of both systems', () => {
    const both = [{ name: 'installers-linux', expired: false }, { name: 'installers-macos', expired: false }, { name: 'coverage', expired: false }]
    expect(hasInstallers(both)).toBe(true)
    expect(hasInstallers(both.slice(1))).toBe(false)
    expect(hasInstallers(both.map((a) => ({ ...a, expired: true })))).toBe(false)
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
