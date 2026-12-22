import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { ProjectInfo } from '@shared/types'
import { resumeFacts, type FactsSession } from '../../../src/main/knowledge/resumeFacts'

let dir: string
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'apiary-facts-')) })
afterEach(() => { rmSync(dir, { recursive: true, force: true }) })

const reply = (tokens: number, extra: object = {}): object => ({
  type: 'assistant', gitBranch: 'fix/login', ...extra,
  message: { role: 'assistant', usage: { input_tokens: 10, cache_creation_input_tokens: 90, cache_read_input_tokens: tokens - 100, output_tokens: 5 } },
})

function session(lines: object[], over: Partial<FactsSession> = {}): FactsSession {
  const filePath = join(dir, 's.jsonl')
  writeFileSync(filePath, `${lines.map((l) => JSON.stringify(l)).join('\n')}\n`)
  return { filePath, fileSize: 2_500_000, messageCount: null, gitBranch: 'main', cwd: '/work/proj', projectPath: '/work/proj', lastActiveAtMs: 1000, fileMtimeMs: 2000, ...over }
}

const project = (over: Partial<ProjectInfo> = {}) => async (path: string): Promise<ProjectInfo> => ({ path, repoRoot: path, isWorktree: false, branch: 'fix/login', exists: true, ...over })

describe('resumeFacts', () => {
  it('takes the context size and the branch Claude last reported', async () => {
    const s = session([reply(50_000), reply(140_000), reply(999_000, { isSidechain: true })])
    expect(await resumeFacts(s, project())).toEqual({ lastActive: 1000, size: { unit: 'tokens', count: 140_000 }, branch: 'fix/login', folder: null })
  })

  it('reads only the end of a long transcript', async () => {
    const filler = { type: 'user', message: { role: 'user', content: 'x'.repeat(100_000) } }
    const s = session([reply(140_000), filler, filler, filler], { messageCount: 1900 })
    expect((await resumeFacts(s, project())).size).toEqual({ unit: 'messages', count: 1900 })
  })

  it('falls back to the message count, then the file size, after a compaction or with no usage', async () => {
    const compacted = session([reply(140_000), { type: 'system', subtype: 'compact_boundary' }], { messageCount: 40 })
    expect((await resumeFacts(compacted, project())).size).toEqual({ unit: 'messages', count: 40 })
    expect((await resumeFacts(session([{ type: 'user' }]), project())).size).toEqual({ unit: 'bytes', count: 2_500_000 })
  })

  it('leaves the size out for a transcript it cannot read and a store that knows none', async () => {
    const s = session([], { filePath: join(dir, 'missing.jsonl'), fileSize: 0 })
    expect(await resumeFacts(s, project())).toMatchObject({ size: null, branch: 'main' })
  })

  it('says when the folder is on another branch, or is gone', async () => {
    const s = session([reply(1000)])
    expect((await resumeFacts(s, project({ branch: 'main' }))).folder).toEqual({ state: 'moved', branch: 'main' })
    expect((await resumeFacts(s, project({ exists: false, branch: null }))).folder).toEqual({ state: 'gone' })
    expect((await resumeFacts(s, project({ branch: null }))).folder).toBeNull()
    expect((await resumeFacts(s)).folder).toBeNull()
  })
})
