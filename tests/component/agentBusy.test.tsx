import { describe, it, expect } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { openAgentChat, type AgentChat } from './agentWorld'
import { until } from './helpers'

/** Each agent's chat looks at work as its own CLI does: Antigravity's glyph and words are not Claude's. */
const glyph = (testId = 'chat-working'): HTMLElement | null => document.querySelector(`[data-testid="${testId}"] .busy-glyph`)
const said = (testId: string): string => document.querySelector(`[data-testid="${testId}"]`)?.textContent ?? ''
const word = (): string => document.querySelector('.chat-working-verb')?.textContent ?? ''

async function busy(provider: 'claude' | 'antigravity'): Promise<AgentChat> {
  const chat = await openAgentChat({ provider })
  chat.play({ status: 'busy', turnStartedAt: Date.now() })
  await expect.element(page.getByTestId('chat-working')).toBeVisible()
  return chat
}

const finish = (chat: AgentChat): void => {
  chat.play({ status: 'idle', lastTurn: { durationMs: 16_000, endedAt: Date.now() } })
}

describe('an agent at work', () => {
  it('an Antigravity chat draws its braille glyph, whatever was chosen for Claude, and says Generating', async () => {
    const chat = await openAgentChat({ settings: { busyAnimation: 'orbit', busyAnimationColor: 'claude' } })
    chat.play({ status: 'busy', turnStartedAt: Date.now() })
    await expect.element(page.getByTestId('chat-working')).toBeVisible()
    expect(glyph()?.dataset.busyAnimation).toBe('braille')
    expect(glyph()?.querySelectorAll('.busy-braille-dot')).toHaveLength(8)
    expect(word()).toBe('Generating…')
    expect(said('chat-working')).toContain('Antigravity is working')
    chat.play({ streaming: { text: '', thinking: true, thinkingSince: Date.now(), thinkingTokens: 12 } })
    await expect.poll(word).toBe('Thinking…')
  })

  it('its gap goes round, moving only what the compositor animates, in more than one colour', async () => {
    await busy('antigravity')
    const dots = [...glyph()!.querySelectorAll('.busy-braille-dot')]
    const out = (): number[] => dots.flatMap((d, i) => (getComputedStyle(d).opacity === '0' ? [i] : []))
    await expect.poll(() => out().length).toBe(1)
    const first = out()[0]
    await expect.poll(() => out()[0]).not.toBe(first)
    const animated = new Set(glyph()!.getAnimations({ subtree: true }).flatMap((a) => (a.effect as KeyframeEffect).getKeyframes().flatMap((k) => Object.keys(k))))
    for (const about of ['offset', 'computedOffset', 'easing', 'composite']) animated.delete(about)
    expect([...animated]).toEqual(['opacity'])
    expect(new Set(dots.map((d) => getComputedStyle(d).backgroundColor)).size).toBe(6)
  })

  it('a finished Antigravity turn is "Worked for" beside a still braille mark', async () => {
    const chat = await busy('antigravity')
    finish(chat)
    await expect.poll(() => said('chat-status-turn')).toMatch(/^Worked for 16s/)
    expect(glyph('chat-status-turn')?.dataset.busyAnimation).toBe('braille')
    expect(glyph('chat-status-turn')?.getAnimations({ subtree: true })).toEqual([])
    expect(said('chat-status-turn')).not.toContain('✻')
  })

  it('a Claude chat keeps the chosen animation, its verbs and ✻', async () => {
    const chat = await busy('claude')
    expect(glyph()?.dataset.busyAnimation).toBe('spark')
    expect(word()).not.toBe('Generating…')
    finish(chat)
    await expect.poll(() => said('chat-status-turn')).toMatch(/^✻\w+ for 16s/)
  })

  it.each([['ready', true], ['off', false]] as const)('Settings → Themes, with Antigravity %s, says it has its own: %s', async (antigravity, shown) => {
    const { fake } = await openAgentChat({ provider: 'claude', antigravity })
    fake.emit('openSettingsDialog')
    await until(() => document.querySelector('[data-testid="settings-dialog"]') !== null)
    await userEvent.click(page.getByTestId('settings-nav-themes'))
    await until(() => document.querySelector('.busy-choices') !== null)
    await expect.poll(() => said('settings-dialog').includes('Antigravity uses its own.')).toBe(shown)
  })
})
