import { describe, expect, it, vi } from 'vitest'
import { UUID_RE } from '@shared/domain/ids'
import { PROVIDERS } from '@shared/providers'
import { createCodexAdapter } from '../../../../src/main/providers/codex'
import type { ProviderContext } from '../../../../src/main/providers/types'

const child = vi.hoisted(() => ({ spawn: vi.fn(), execFile: vi.fn(), exec: vi.fn(), fork: vi.fn() }))
vi.mock('node:child_process', () => child)

const CONTEXT: Partial<ProviderContext> = { binary: () => null, searchPath: false, isolation: null, isOn: () => false }

describe('the Codex adapter', () => {
  const codex = createCodexAdapter(CONTEXT as ProviderContext)

  it('starts nothing when it is made, or while Codex is switched off', async () => {
    expect(codex.capabilities).toBe(PROVIDERS.codex.capabilities)
    expect(codex.nativeId).toBe(UUID_RE)
    await expect(codex.conversations?.list()).resolves.toEqual([])
    await codex.close?.()
    for (const fn of Object.values(child)) expect(fn).not.toHaveBeenCalled()
  })

  it('has no run for one answer: every way Codex runs a prompt lets it use its tools', () => {
    expect([codex.oneShot, codex.handover]).toEqual([null, null])
  })
})
