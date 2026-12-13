import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { buildWorld, EXISTING, type World } from './support'

const SLOW = { timeout: 30_000 }
let world: World | null = null
afterEach(async () => { await world?.stop(); world = null })

const said = (w: World): string[] => w.residents.history('regent').filter((m) => m.role === 'assistant').map((m) => m.text)
const release = (w: World, name: string): void => { writeFileSync(join(w.home, `release-${name}`), '') }

describe('a proactive wake queued behind a turn', () => {
  it('a claude that answers each queued line in its own turn: a person\'s message after the first result does not open the queued wake\'s guard', async () => {
    world = await buildWorld()
    const w = world
    const send = vi.spyOn(w.driver, 'send')
    w.script({
      '[Proactive signals A': [{ text: 'Looking.', until: 'a' }],
      // B says nothing until released, so its turn has not shown itself when the person writes.
      '[Proactive signals B': [{ until: 'b' }, { mcp: 'send_to_session', args: { sessionId: EXISTING, text: 'go on' } }, { text: 'B done.' }],
      'hello': [{ text: 'Hi.' }],
    })
    await w.residents.outside.sendProactive('regent', '[Proactive signals A]\nfirst')
    await w.residents.outside.sendProactive('regent', '[Proactive signals B]\nsecond')
    release(w, 'a')
    await vi.waitFor(() => { expect(said(w)).toContain('Looking.') }, SLOW)
    await w.residents.send('regent', 'hello')
    expect(w.residents.outside.currentOrigin('regent')).toBe('proactive')
    release(w, 'b')
    await vi.waitFor(() => { expect(said(w).join('\n')).toMatch(/MCP FAILED: send_to_session/) }, SLOW)
    expect(send).not.toHaveBeenCalled()
    await vi.waitFor(() => { expect(said(w)).toContain('Hi.') }, SLOW)
    // Every proactive line is answered now: the person's next turn is theirs again.
    await w.residents.send('regent', 'hello')
    expect(w.residents.outside.currentOrigin('regent')).toBe('user')
  }, 60_000)
})
