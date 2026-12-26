import { mkdirSync, mkdtempSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { warnOfAccountFolder } from '../../../src/main/accounts/inheritedFolder'
import { log } from '../../../src/main/log/logger'

describe('warnOfAccountFolder', () => {
  afterEach(() => { vi.restoreAllMocks() })

  /** What is logged when Claude's folder is `folder`, beside Apiary's `accounts/work`. */
  async function warned(folder: string): Promise<unknown[][]> {
    const dir = mkdtempSync(join(tmpdir(), 'config-root-'))
    for (const made of ['accounts/work', 'accounts-old/work', '.claude']) mkdirSync(join(dir, made), { recursive: true })
    symlinkSync(join(dir, 'accounts', 'work'), join(dir, 'link'))
    const warn = vi.spyOn(log, 'warn').mockImplementation(() => {})
    await warnOfAccountFolder({ configRoot: join(dir, folder), accountsDir: join(dir, 'accounts') })
    return warn.mock.calls
  }

  it.each(['accounts/work', 'link'])('says once that an added account is used as the main one, and not which: %s', async (folder) => {
    const calls = await warned(folder)
    expect(calls).toEqual([['accounts', expect.stringContaining('CLAUDE_CONFIG_DIR')]])
    expect(JSON.stringify(calls)).not.toContain('work')
  })

  it.each(['.claude', 'accounts-old/work', 'accounts/gone'])('says nothing for %s', async (folder) => {
    expect(await warned(folder)).toEqual([])
  })
})
