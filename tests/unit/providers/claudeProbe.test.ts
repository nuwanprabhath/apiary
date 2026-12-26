import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createClaudeAdapter, type ClaudeAdapterDeps } from '../../../src/main/providers/claude/claudeAdapter'
import { createClaudeProbe, type ClaudeProbeDeps } from '../../../src/main/providers/claude/claudeProbe'
import { stubAccounts } from '../../fixtures/launchAccounts'

let dir: string
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'apiary-claude-probe-')) })
afterEach(() => { rmSync(dir, { recursive: true, force: true }) })

function program(body: string): string {
  const path = join(dir, 'claude')
  writeFileSync(path, `#!/bin/sh\n${body}\n`)
  chmodSync(path, 0o755)
  return path
}

const probing = (bin: string | undefined, more: Partial<ClaudeProbeDeps> = {}) =>
  createClaudeProbe({ claudeBin: () => bin, searchPath: false, env: () => ({}), shell: '/bin/sh', ...more })

const NOT_FOUND = { readiness: 'not-found', version: null }
const UNKNOWN = { readiness: 'ready', version: null }

describe('looking for claude', () => {
  it('is measured by the adapter, so a path with nothing there is not found', async () => {
    const adapter = createClaudeAdapter({
      launch: { claudeBin: () => join(dir, 'nothing-here') }, searchPath: false, accounts: stubAccounts(), endRuns: async () => {},
    } as unknown as ClaudeAdapterDeps)
    expect(await adapter.probe()).toEqual(NOT_FOUND)
    await adapter.close?.()
  })

  it('reads the version from the last line, past what a shell profile prints', async () => {
    const bin = program('echo "welcome, node 22.1.0"\n[ "$1" = --version ] && echo "2.1.358 (Claude Code)"')
    expect(await probing(bin).probe()).toEqual({ readiness: 'ready', version: '2.1.358' })
  })

  it('does not search PATH where that is not allowed', async () => {
    expect(await probing(undefined).probe()).toEqual(NOT_FOUND)
  })

  it('searches the shell\'s PATH when no path is set', async () => {
    program('echo "3.0.0 (Claude Code)"')
    // A shell that reads no profile, so no machine's own `claude` can be the one found.
    const shell = join(dir, 'shell')
    writeFileSync(shell, '#!/bin/sh\nshift\nexec /bin/sh "$@"\n')
    chmodSync(shell, 0o755)
    const found = probing(undefined, { searchPath: true, shell, env: () => ({ PATH: `${dir}:/usr/bin:/bin` }) })
    expect(await found.probe()).toEqual({ readiness: 'ready', version: '3.0.0' })
  })

  it('never holds a start back for a program that fails, or that is slow', async () => {
    expect(await probing(program('exit 1')).probe()).toEqual(UNKNOWN)
    expect(await probing(program('sleep 30'), { timeoutMs: 200 }).probe()).toEqual(UNKNOWN)
  })

  it('leaves nothing running once closed, and starts nothing after', async () => {
    const looking = probing(program('sleep 30'))
    const found = looking.probe()
    await looking.close()
    expect(await found).toEqual(UNKNOWN)
    expect(await looking.probe()).toEqual(UNKNOWN)
  })
})
