/** The `agy` process a chat really starts: what it is given, and that none outlives a failed start. */
import { chmodSync, existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { createAntigravityChat } from '../../src/main/providers/antigravity/chat'
import { ShortLivedAgy } from '../../src/main/providers/antigravity/shortLived'
import { antigravityDeps } from '../fixtures/scriptedAgy'
import { asSessionId } from '@shared/domain/ids'

/** A program that notes its pid and environment, then does `then`. */
function program(then: string): { binary: string; pid: () => number; env: () => string } {
  const dir = mkdtempSync(join(tmpdir(), 'agy-process-'))
  const binary = join(dir, 'agy')
  writeFileSync(binary, `#!/bin/sh\nenv > "${dir}/env"\necho $$ > "${dir}/pid"\n${then}\n`)
  chmodSync(binary, 0o755)
  return {
    binary,
    pid: () => Number(readFileSync(join(dir, 'pid'), 'utf8')),
    env: () => (existsSync(join(dir, 'env')) ? readFileSync(join(dir, 'env'), 'utf8') : ''),
  }
}

const alive = (pid: number): boolean => {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

function creating(binary: string) {
  const { deps } = antigravityDeps()
  const chat = createAntigravityChat({ ...deps, binary: () => binary, start: undefined })
  const request = { cwd: tmpdir(), account: null, policy: null, extra: null, options: {}, forkOf: null, named: asSessionId }
  return chat.create?.(request, { changed: () => {}, moved: () => {} }, new AbortController().signal)
}

describe('the agy a chat starts', () => {
  it('is given no Claude or Anthropic value, and is gone once a failed start settles', async () => {
    vi.stubEnv('ANTHROPIC_API_KEY', 'sk-test')
    vi.stubEnv('CLAUDE_CONFIG_DIR', '/somewhere')
    vi.stubEnv('APIARY_AGY_MARK', 'kept')
    // Reads the first request, answers with an error, then would stay.
    const agy = program('read line\necho \'{"jsonrpc":"2.0","id":1,"error":{"code":-32603,"message":"broken"}}\'\nexec sleep 60')
    await expect(creating(agy.binary)).rejects.toThrow('broken')
    expect(agy.env()).toContain('APIARY_AGY_MARK=kept')
    expect(agy.env()).not.toMatch(/^(CLAUDE|ANTHROPIC)_/m)
    await expect.poll(() => alive(agy.pid())).toBe(false)
    vi.unstubAllEnvs()
  })

  it('settles when the program ends without a word', async () => {
    const agy = program('exit 3')
    await expect(creating(agy.binary)).rejects.toThrow(/agy stopped/)
    await expect.poll(() => alive(agy.pid())).toBe(false)
  })
})

describe('a run of agy for one answer', () => {
  it('is ended when it takes too long, with what it wrote as the reason', async () => {
    const agy = program('echo "still thinking" >&2\nexec sleep 60')
    await expect(new ShortLivedAgy().run(2_000)(agy.binary, [])).rejects.toThrow('still thinking')
    expect(alive(agy.pid())).toBe(false)
  })
})
