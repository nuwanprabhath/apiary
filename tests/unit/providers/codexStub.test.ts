import { describe, it, expect, vi } from 'vitest'
import { PROVIDER_CAPABILITIES } from '@shared/domain/provider'
import { createCodexAdapter } from '../../../src/main/providers/codex'

const child = vi.hoisted(() => ({ spawn: vi.fn(), execFile: vi.fn(), exec: vi.fn(), fork: vi.fn() }))
vi.mock('node:child_process', () => child)

describe('the Codex stub', () => {
  it('starts nothing', async () => {
    const codex = createCodexAdapter()
    expect(await codex.probe()).toEqual({ readiness: 'not-available', version: null })
    expect(codex.capabilities).toBe(PROVIDER_CAPABILITIES.codex)
    const described = new Set(['id', 'capabilities', 'screen', 'probe'])
    const parts = Object.entries(codex).filter(([key]) => !described.has(key))
    expect(parts.map(([key]) => key).sort()).toEqual(['accounts', 'chat', 'close', 'conversations', 'handover', 'launch', 'oneShot', 'source', 'usage'])
    expect(parts.filter(([, value]) => value !== null)).toEqual([])
    for (const fn of Object.values(child)) expect(fn).not.toHaveBeenCalled()
  })
})
