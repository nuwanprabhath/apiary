import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { configArgs, configPath } from '../../.claude/hooks/configPath.mjs'
import { srcNeedingRedTest } from '../../.claude/hooks/testsFailOnBase.mjs'

/** `git log` as the hook asks for it: each commit is \x01<trailer>\x02 then its changed files. */
function logOf(commits: { trailer: string; files: string[] }[]): (args: string[]) => string {
  return () => commits.map((c) => `\x01${c.trailer}\x02\n\n${c.files.join('\n')}\n`).join('\n')
}

describe('which src files a branch must prove with a red-on-base test', () => {
  it('keeps a feature commit\'s files even when another commit on the branch carries a No-Red-Test-Reason', () => {
    const git = logOf([
      { trailer: 'comments only.', files: ['src/main/a.ts'] },
      { trailer: '', files: ['src/main/feature.ts', 'tests/unit/feature.test.ts'] },
    ])
    expect(srcNeedingRedTest(['src/main/a.ts', 'src/main/feature.ts'], 'base', git)).toEqual(['src/main/feature.ts'])
  })

  it('exempts the branch only when every changed src file came from commits with a reason', () => {
    const git = logOf([
      { trailer: 'layout only.', files: ['src/renderer/x.tsx'] },
      { trailer: 'comments only.', files: ['src/main/a.ts'] },
    ])
    expect(srcNeedingRedTest(['src/renderer/x.tsx', 'src/main/a.ts'], 'base', git)).toEqual([])
  })

  it('needs every changed src file proved when no commit gives a reason', () => {
    const git = logOf([{ trailer: '', files: ['src/main/a.ts'] }, { trailer: '', files: ['src/main/b.ts'] }])
    expect(srcNeedingRedTest(['src/main/a.ts', 'src/main/b.ts'], 'base', git)).toEqual(['src/main/a.ts', 'src/main/b.ts'])
  })
})

describe('where the hooks find a tool config', () => {
  const root = join(import.meta.dirname, '../..')

  it('takes the one under config/', () => {
    expect(configPath(root, 'config/vitest/unit.config.ts', 'vitest.config.ts')).toBe('config/vitest/unit.config.ts')
    expect(configArgs(root, '--config', 'config/lint/knip.json')).toEqual(['--config', 'config/lint/knip.json'])
  })

  // A branch's base, or a worktree, from before the configs moved.
  it('takes the one at the root of a tree with no config/', () => {
    const older = join(root, 'src')
    expect(configPath(older, 'config/vitest/unit.config.ts', 'vitest.config.ts')).toBe('vitest.config.ts')
    expect(configArgs(older, '--config', 'config/lint/knip.json')).toEqual([])
  })
})
