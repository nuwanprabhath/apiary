import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { buildWorld, EXISTING, type World } from './support'

const SLOW = { timeout: 30_000 }
let world: World | null = null
afterEach(async () => { await world?.stop(); world = null })

const said = (w: World): string[] => w.residents.history('regent').filter((m) => m.role === 'assistant').map((m) => m.text)
/** A wake asked for while another turn runs: it resolves only once claude has it. */
const wakeLater = (w: World, text: string): void => { w.residents.outside.sendProactive('regent', text).catch((e: unknown) => { throw e }) }
const idle = async (w: World): Promise<void> => { await vi.waitFor(() => { expect(w.residents.list().find((r) => r.id === 'regent')?.state).not.toBe('working') }, SLOW) }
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
    // Every proactive line was answered before it was written, so that turn was theirs.
    expect(w.residents.outside.currentOrigin('regent')).toBe('user')
  }, 60_000)

  it('a wake queued mid-turn and answered in a turn of its own leaves nothing behind: the person\'s next turn is theirs, five times over', async () => {
    world = await buildWorld()
    const w = world
    const scenarios: Record<string, unknown[]> = { 'hello': [{ text: 'Hi.' }] }
    for (let i = 0; i < 5; i += 1) {
      scenarios[`go ${String(i)}`] = [{ text: `Working ${String(i)}.`, until: `u${String(i)}` }]
      scenarios[`[Proactive signals ${String(i)}`] = [{ text: `Wake ${String(i)} done.` }]
    }
    w.script(scenarios)
    for (let i = 0; i < 5; i += 1) {
      await w.residents.send('regent', `go ${String(i)}`)
      wakeLater(w, `[Proactive signals ${String(i)}]\nwake`)
      release(w, `u${String(i)}`)
      await vi.waitFor(() => { expect(said(w)).toContain(`Wake ${String(i)} done.`) }, SLOW)
      await idle(w)
      await w.residents.send('regent', 'hello')
      expect(w.residents.outside.currentOrigin('regent')).toBe('user')
      await vi.waitFor(() => { expect(said(w).filter((t) => t === 'Hi.')).toHaveLength(i + 1) }, SLOW)
      await idle(w)
    }
  }, 90_000)

  it('a person who writes while a turn claude opened itself runs ahead of a wake waits for both, and then has a turn of their own', async () => {
    world = await buildWorld()
    const w = world
    const send = vi.spyOn(w.driver, 'send')
    w.script({
      'go': [{ text: 'Started a task.', until: 'u' }, { then: [{ until: 'bg' }, { text: 'The task finished.' }] }],
      '[Proactive signals P': [{ until: 'p' }, { mcp: 'send_to_session', args: { sessionId: EXISTING, text: 'go on' } }, { text: 'P done.' }],
      'hello': [{ text: 'Hi.' }],
    })
    await w.residents.send('regent', 'go')
    wakeLater(w, '[Proactive signals P]\nwake')
    release(w, 'u')
    await vi.waitFor(() => { expect(w.residents.outside.currentOrigin('regent')).toBe('proactive') }, SLOW)
    await w.residents.send('regent', 'hello')
    release(w, 'bg')
    // The result of claude's own turn answers no wake: the person's line still waits for the wake's.
    await vi.waitFor(() => { expect(said(w)).toContain('The task finished.') }, SLOW)
    expect(w.residents.outside.currentOrigin('regent')).toBe('proactive')
    release(w, 'p')
    await vi.waitFor(() => { expect(said(w).join('\n')).toMatch(/MCP FAILED: send_to_session/) }, SLOW)
    expect(send).not.toHaveBeenCalled()
    await vi.waitFor(() => { expect(said(w)).toContain('Hi.') }, SLOW)
    expect(w.residents.outside.currentOrigin('regent')).toBe('user')
  }, 60_000)

  it('a wake held when the person presses Stop has its own turn next, and the person\'s next turn is theirs', async () => {
    world = await buildWorld()
    const w = world
    const send = vi.spyOn(w.driver, 'send')
    w.script({
      'go': [{ text: 'Working on it.', until: 'u' }],
      '[Proactive signals D': [{ mcp: 'send_to_session', args: { sessionId: EXISTING, text: 'go on' } }, { text: 'D done.' }],
      'hello': [{ text: 'Hi.' }],
    })
    await w.residents.send('regent', 'go')
    await vi.waitFor(() => { expect(w.residents.list().find((r) => r.id === 'regent')?.activity).toBe('Writing') }, SLOW)
    wakeLater(w, '[Proactive signals D]\nwake')
    w.residents.stop('regent')
    await vi.waitFor(() => { expect(said(w).join('\n')).toMatch(/MCP FAILED: send_to_session/) }, SLOW)
    expect(send).not.toHaveBeenCalled()
    await idle(w)
    await w.residents.send('regent', 'hello')
    expect(w.residents.outside.currentOrigin('regent')).toBe('user')
    await vi.waitFor(() => { expect(said(w)).toContain('Hi.') }, SLOW)
  }, 60_000)

  it('two wakes that come in the person\'s turn do not fold into it: they share the turn after it', async () => {
    world = await buildWorld()
    const w = world
    w.script({ 'go': [{ text: 'Working on it.', until: 'u' }], '[Proactive signals 1': [{ text: 'Both seen.' }], 'hello': [{ text: 'Hi.' }] }, true)
    await w.residents.send('regent', 'go')
    wakeLater(w, '[Proactive signals 1]\nfirst')
    wakeLater(w, '[Proactive signals 2]\nsecond')
    expect(w.residents.outside.currentOrigin('regent')).toBe('user')
    release(w, 'u')
    await vi.waitFor(() => { expect(said(w)).toContain('Both seen.') }, SLOW)
    expect(w.residents.outside.currentOrigin('regent')).toBe('proactive')
    await idle(w)
    expect(said(w)).toEqual(['Working on it.', 'Both seen.'])
    await w.residents.send('regent', 'hello')
    expect(w.residents.outside.currentOrigin('regent')).toBe('user')
  }, 60_000)

  it('a burst of check-backs, then the person: the check-backs share a turn and the person\'s message has its own', async () => {
    world = await buildWorld()
    const w = world
    w.script({ '[Check-back 0': [{ text: 'Looking.', until: 'c' }], '[Check-back 1': [{ text: 'All checked.' }], 'hello': [{ text: 'Hi.' }] })
    await w.residents.outside.sendProactive('regent', '[Check-back 0]')
    await w.residents.send('regent', 'hello')
    for (let i = 1; i < 10; i += 1) wakeLater(w, `[Check-back ${String(i)}]`)
    release(w, 'c')
    await vi.waitFor(() => { expect(said(w)).toContain('All checked.') }, SLOW)
    expect(said(w)).toEqual(['Looking.', 'Hi.', 'All checked.'])
    await idle(w)
    await w.residents.send('regent', 'hello')
    expect(w.residents.outside.currentOrigin('regent')).toBe('user')
  }, 60_000)
})
