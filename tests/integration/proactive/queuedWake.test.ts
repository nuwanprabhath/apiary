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

  it('a wake queued mid-turn and answered in a turn of its own leaves nothing behind: the person\'s next turn is theirs, five times over', async () => {
    world = await buildWorld()
    const w = world
    const scenarios: Record<string, unknown[]> = { 'hello': [{ text: 'Hi.' }] }
    for (let i = 0; i < 5; i += 1) {
      scenarios[`go ${String(i)}`] = [{ text: `Working ${String(i)}.`, until: `u${String(i)}` }]
      scenarios[`[Proactive signals ${String(i)}`] = [{ text: `Wake ${String(i)} done.` }]
    }
    w.script(scenarios)
    const idle = async (): Promise<void> => { await vi.waitFor(() => { expect(w.residents.list().find((r) => r.id === 'regent')?.state).not.toBe('working') }, SLOW) }
    for (let i = 0; i < 5; i += 1) {
      await w.residents.send('regent', `go ${String(i)}`)
      await w.residents.outside.sendProactive('regent', `[Proactive signals ${String(i)}]\nwake`)
      release(w, `u${String(i)}`)
      await vi.waitFor(() => { expect(said(w)).toContain(`Wake ${String(i)} done.`) }, SLOW)
      await idle()
      await w.residents.send('regent', 'hello')
      expect(w.residents.outside.currentOrigin('regent')).toBe('user')
      await vi.waitFor(() => { expect(said(w).filter((t) => t === 'Hi.')).toHaveLength(i + 1) }, SLOW)
      await idle()
    }
  }, 90_000)

  it('a person who writes before a turn claude opened itself shows anything: that turn\'s result answers no wake, so a second line is still held until the wake\'s replay and result', async () => {
    world = await buildWorld()
    const w = world
    const send = vi.spyOn(w.driver, 'send')
    w.script({
      'go': [{ text: 'Started a task.', until: 'u' }, { then: [{ until: 'bg' }, { text: 'The task finished.' }] }],
      '[Proactive signals P': [{ until: 'p' }, { mcp: 'send_to_session', args: { sessionId: EXISTING, text: 'go on' } }, { text: 'P done.' }],
      'hello': [{ text: 'Hi.' }],
      'again': [{ text: 'Hi again.' }],
    })
    await w.residents.send('regent', 'go')
    await w.residents.outside.sendProactive('regent', '[Proactive signals P]\nwake')
    release(w, 'u')
    await vi.waitFor(() => { expect(w.residents.list().find((r) => r.id === 'regent')?.state).not.toBe('working') }, SLOW)
    await w.residents.send('regent', 'hello')
    expect(w.residents.outside.currentOrigin('regent')).toBe('proactive')
    release(w, 'bg')
    await vi.waitFor(() => { expect(said(w)).toContain('The task finished.') }, SLOW)
    await vi.waitFor(() => { expect(w.residents.list().find((r) => r.id === 'regent')?.state).not.toBe('working') }, SLOW)
    await w.residents.send('regent', 'again')
    expect(w.residents.outside.currentOrigin('regent')).toBe('proactive')
    release(w, 'p')
    await vi.waitFor(() => { expect(said(w).join('\n')).toMatch(/MCP FAILED: send_to_session/) }, SLOW)
    expect(send).not.toHaveBeenCalled()
    await vi.waitFor(() => { expect(said(w)).toContain('Hi again.') }, SLOW)
    await vi.waitFor(() => { expect(w.residents.list().find((r) => r.id === 'regent')?.state).not.toBe('working') }, SLOW)
    await w.residents.send('regent', 'hello')
    expect(w.residents.outside.currentOrigin('regent')).toBe('user')
  }, 60_000)

  it('a wake claude drops when the person presses Stop holds only the person\'s next turn: once that turn\'s line is replayed and answered, the one after is theirs', async () => {
    world = await buildWorld()
    const w = world
    const send = vi.spyOn(w.driver, 'send')
    w.script({
      'go': [{ text: 'Working on it.', until: 'u' }],
      '[Proactive signals D': [{ mcp: 'send_to_session', args: { sessionId: EXISTING, text: 'go on' } }, { text: 'D done.' }],
      'hello': [{ text: 'Hi.' }],
      'again': [{ text: 'Hi again.' }],
    })
    const idle = async (): Promise<void> => { await vi.waitFor(() => { expect(w.residents.list().find((r) => r.id === 'regent')?.state).not.toBe('working') }, SLOW) }
    await w.residents.send('regent', 'go')
    await vi.waitFor(() => { expect(w.residents.list().find((r) => r.id === 'regent')?.activity).toBe('Writing') }, SLOW)
    await w.residents.outside.sendProactive('regent', '[Proactive signals D]\nwake')
    w.residents.stop('regent')
    await idle()
    await w.residents.send('regent', 'hello')
    expect(w.residents.outside.currentOrigin('regent')).toBe('proactive')
    await vi.waitFor(() => { expect(said(w)).toContain('Hi.') }, SLOW)
    await idle()
    await w.residents.send('regent', 'again')
    expect(w.residents.outside.currentOrigin('regent')).toBe('user')
    await vi.waitFor(() => { expect(said(w)).toContain('Hi again.') }, SLOW)
    expect(said(w)).not.toContain('D done.')
    expect(send).not.toHaveBeenCalled()
  }, 60_000)

  it('two wakes folded into the person\'s turn are both replayed, and that turn\'s one result answers all three lines', async () => {
    world = await buildWorld()
    const w = world
    w.script({ 'go': [{ text: 'Working on it.', until: 'u' }], 'hello': [{ text: 'Hi.' }] }, true)
    await w.residents.send('regent', 'go')
    await w.residents.outside.sendProactive('regent', '[Proactive signals 1]\nfirst')
    await w.residents.outside.sendProactive('regent', '[Proactive signals 2]\nsecond')
    expect(w.residents.outside.currentOrigin('regent')).toBe('proactive')
    release(w, 'u')
    await vi.waitFor(() => { expect(said(w)).toContain('Working on it.') }, SLOW)
    await vi.waitFor(() => { expect(w.residents.list().find((r) => r.id === 'regent')?.state).not.toBe('working') }, SLOW)
    await w.residents.send('regent', 'hello')
    expect(w.residents.outside.currentOrigin('regent')).toBe('user')
  }, 60_000)

  it('a turn claude opens itself when a background task ends answers no queued line: the person\'s next turn stays proactive until the wake\'s own result', async () => {
    world = await buildWorld()
    const w = world
    const send = vi.spyOn(w.driver, 'send')
    w.script({
      'go': [{ text: 'Started a task.', until: 'u' }, { then: [{ text: 'The task finished.' }] }],
      '[Proactive signals P': [{ until: 'p' }, { mcp: 'send_to_session', args: { sessionId: EXISTING, text: 'go on' } }, { text: 'P done.' }],
      'hello': [{ text: 'Hi.' }],
    })
    await w.residents.send('regent', 'go')
    await w.residents.outside.sendProactive('regent', '[Proactive signals P]\nwake')
    release(w, 'u')
    await vi.waitFor(() => { expect(said(w)).toContain('The task finished.') }, SLOW)
    await vi.waitFor(() => { expect(w.residents.list().find((r) => r.id === 'regent')?.state).not.toBe('working') }, SLOW)
    await w.residents.send('regent', 'hello')
    expect(w.residents.outside.currentOrigin('regent')).toBe('proactive')
    release(w, 'p')
    await vi.waitFor(() => { expect(said(w).join('\n')).toMatch(/MCP FAILED: send_to_session/) }, SLOW)
    expect(send).not.toHaveBeenCalled()
    await vi.waitFor(() => { expect(said(w)).toContain('Hi.') }, SLOW)
    await w.residents.send('regent', 'hello')
    expect(w.residents.outside.currentOrigin('regent')).toBe('user')
  }, 60_000)
})
