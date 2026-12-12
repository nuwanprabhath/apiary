import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { AgentToken } from '../../../src/main/proactive/agentToken'
import { INVESTIGATION_DISALLOWED, Investigations, startInvestigation } from '../../../src/main/proactive/investigations'
import { ProactiveStore } from '../../../src/main/proactive/proactiveStore'

const token = { env: async () => ({ GITLAB_TOKEN: 'glpat-fake' }) } as unknown as AgentToken
function files() {
  const dir = mkdtempSync(join(tmpdir(), 'investigations-'))
  return { main: join(dir, 'p.json'), actions: join(dir, 'a.json') }
}
afterEach(() => { vi.useRealTimers() })

describe('Investigations', () => {
  it('a marked session launches restricted with the token env, an unmarked one does not', async () => {
    vi.useFakeTimers()
    const inv = new Investigations(new ProactiveStore(files()), token)
    inv.mark('s1', 'o1')
    expect(await inv.launchPolicy('s1')).toEqual({ disallowedTools: INVESTIGATION_DISALLOWED, env: { GITLAB_TOKEN: 'glpat-fake' } })
    expect(await inv.launchPolicy('s2')).toBeNull()
  })
  it('the mark survives a new instance over the same file', async () => {
    vi.useFakeTimers()
    const f = files()
    const first = new ProactiveStore(f)
    new Investigations(first, token).mark('s1', 'o1')
    first.flush()
    const again = new Investigations(new ProactiveStore(f), token)
    expect(await again.launchPolicy('s1')).not.toBeNull()
  })
  it('release returns the offer id and clears the mark', async () => {
    vi.useFakeTimers()
    const inv = new Investigations(new ProactiveStore(files()), token)
    inv.mark('s1', 'o1')
    expect(inv.release('s1')).toBe('o1')
    expect(inv.release('s1')).toBeNull()
    expect(await inv.launchPolicy('s1')).toBeNull()
  })
  it('startInvestigation marks the session as soon as it has an id', async () => {
    vi.useFakeTimers()
    const inv = new Investigations(new ProactiveStore(files()), token)
    const driver = {
      startSession: vi.fn(async (_f: string, _t: string, _w: unknown, o?: { onSessionId?: (id: string) => void }) => {
        o?.onSessionId?.('s9')
        return { sessionId: 's9' }
      }),
    }
    const id = await startInvestigation(driver, inv, { kind: 'startSession', folderId: 'f', message: 'look', investigate: true }, { id: 'o7' })
    expect(id).toBe('s9')
    expect(inv.release('s9')).toBe('o7')
  })
})
