import { describe, expect, it, vi } from 'vitest'
import { utilityRunner } from '../../../src/main/app/knowledgeContainer'
import type { OneShotRequest } from '../../../src/main/claude/claudeOneShot'
import type { ProviderRegistry } from '../../../src/main/providers/registry'
import type { OneShot } from '../../../src/main/providers/types'

const ask: OneShotRequest = { prompt: 'hi', timeoutMs: 1, what: 'a theme', tag: 'theme' }

function world() {
  const runs: OneShotRequest[] = []
  const oneShot = vi.fn((): OneShot => ({ busy: false, cancel: () => {}, run: async (req) => { runs.push(req); return 'answer' } }))
  const get = vi.fn(() => ({ oneShot }))
  const runner = utilityRunner({ get } as unknown as Pick<ProviderRegistry, 'get'>, () => ({ CLAUDE_CONFIG_DIR: '/default' }))
  return { runs, oneShot, get, runner }
}

describe('the runner themes, pets, digests and the history scan use', () => {
  it("is the utility provider's adapter's, one per caller, under the default account's environment", async () => {
    const w = world()
    expect(w.runner.busy).toBe(false)
    expect(await w.runner.run(ask)).toBe('answer')
    await w.runner.run({ ...ask, env: { CLAUDE_CONFIG_DIR: '/session' } })
    expect(w.get).toHaveBeenCalledWith('claude')
    expect(w.oneShot).toHaveBeenCalledTimes(1)
    expect(w.runs.map((r) => r.env?.CLAUDE_CONFIG_DIR)).toEqual(['/default', '/session'])
  })

  it('says so when that adapter cannot answer a one-off question', async () => {
    const runner = utilityRunner({ get: () => ({ oneShot: null }) } as unknown as Pick<ProviderRegistry, 'get'>, () => ({}))
    await expect(runner.run(ask)).rejects.toThrow('one-off question')
  })
})
