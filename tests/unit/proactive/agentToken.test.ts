import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { CodeCipher } from '../../../src/main/fs/codeCipher'
import { AgentToken } from '../../../src/main/proactive/agentToken'
import { ProactiveService } from '../../../src/main/proactive/proactiveService'
import { ProactiveStore } from '../../../src/main/proactive/proactiveStore'
import { log } from '../../../src/main/log/logger'
import { PROACTIVE_DEFAULTS } from '@shared/settings/proactiveSettings'

const reverse = (s: string): string => [...s].reverse().join('')
const cipher: CodeCipher = {
  ready: async () => true, available: async () => true,
  encrypt: async (t) => `sealed:${reverse(t)}`,
  decrypt: async (e) => ({ text: reverse(e.slice('sealed:'.length)), stale: false }),
}
const TOKEN = 'glpat-abcdefghijklmnop1234'

function build(c: CodeCipher = cipher) {
  vi.useFakeTimers()
  const dir = mkdtempSync(join(tmpdir(), 'agent-token-'))
  const main = join(dir, 'p.json')
  const store = new ProactiveStore({ main, actions: join(dir, 'a.json') })
  const token = new AgentToken(store, c)
  const service = new ProactiveService({ store, settings: () => PROACTIVE_DEFAULTS, saveSettings: () => {}, now: () => 1, emit: () => {}, agentToken: token })
  return { store, token, service, main }
}
afterEach(() => { vi.useRealTimers() })

describe('the agents\' read-only token', () => {
  it('keeps only the sealed form, and hands the plain one to env()', async () => {
    const { store, token, main } = build()
    await token.set(TOKEN)
    store.flush()
    expect(token.isSet()).toBe(true)
    expect(readFileSync(main, 'utf8')).not.toContain(TOKEN)
    expect(store.read().agentToken).toBe(`sealed:${reverse(TOKEN)}`)
    expect(await token.env()).toEqual({ GITLAB_TOKEN: TOKEN })
  })

  it('clear removes it', async () => {
    const { token } = build()
    await token.set(TOKEN)
    token.clear()
    expect(token.isSet()).toBe(false)
    expect(await token.env()).toEqual({})
  })

  it('refuses a token of the wrong shape with a sentence', async () => {
    const { token } = build()
    await expect(token.set('short')).rejects.toThrow(/8 to 200/)
    await expect(token.set(`${TOKEN} x`)).rejects.toThrow(/8 to 200/)
    expect(token.isSet()).toBe(false)
  })

  it('never shows in the state the windows get', async () => {
    const { service } = build()
    await service.setAgentToken(TOKEN)
    expect(service.state().agentTokenSet).toBe(true)
    expect(JSON.stringify(service.state())).not.toContain(TOKEN)
    await service.setAgentToken(null)
    expect(service.state().agentTokenSet).toBe(false)
  })

  it('runs without a token it cannot decrypt, keeps it set, and warns once', async () => {
    const warn = vi.spyOn(log, 'warn').mockImplementation(() => {})
    const sealedElsewhere: CodeCipher = { ...cipher, decrypt: async () => { throw new Error('bad signature') } }
    const { token, service } = build(sealedElsewhere)
    await token.set(TOKEN)
    expect(await token.env()).toEqual({})
    expect(await token.env()).toEqual({})
    expect(token.isSet()).toBe(true)
    expect(service.state().agentTokenSet).toBe(true)
    expect(warn).toHaveBeenCalledTimes(1)
    expect(JSON.stringify(warn.mock.calls)).not.toContain(TOKEN)
    await token.set(TOKEN)
    await token.env()
    expect(warn).toHaveBeenCalledTimes(2)
    warn.mockRestore()
  })
})
