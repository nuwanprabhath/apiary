import { describe, expect, it, vi } from 'vitest'
import { build, children, FRIDAY, regent } from './support'

const prompts = (i: number): string[] => (children[i]?.written ?? []).flatMap((l) => {
  const m = JSON.parse(l) as { type?: string; message?: { content?: { text: string }[] } }
  return m.type === 'user' ? [(m.message?.content ?? []).map((b) => b.text).join('')] : []
})
const takes = (i: number, text: string): void => {
  children[i]?.stdout.write(`${JSON.stringify({ type: 'user', isReplay: true, message: { role: 'user', content: [{ type: 'text', text }] } })}\n`)
}

describe('a note to Regent across a restart of Apiary', () => {
  it('raised in the owner\'s turn and not taken in, it arrives once at the next start, and a taken-in one never again', async () => {
    vi.setSystemTime(FRIDAY(10))
    const first = build([regent()]).service
    first.start()
    await first.send('regent', 'a question of mine')
    await vi.waitFor(() => { expect(prompts(0)).toHaveLength(1) })
    takes(0, 'a question of mine')
    first.outside.note('regent', { text: '[Session event, session x] Its turn ended.', label: 'x finished a turn' })
    await vi.advanceTimersByTimeAsync(0)
    expect(prompts(0)).toHaveLength(1)
    const gone = first.dispose()
    await vi.advanceTimersByTimeAsync(10_000)
    await gone

    const again = build([regent()]).service
    again.start()
    await vi.waitFor(() => { expect(prompts(1)).toHaveLength(1) })
    expect(prompts(1)[0]).toMatch(/\[Raised 2026-10-30 .*, delivered late\]\n\[Session event, session x\] Its turn ended\./)
    expect(again.history('regent').filter((m) => m.text === 'x finished a turn')).toHaveLength(1)
    takes(1, prompts(1)[0] ?? '')
    await vi.advanceTimersByTimeAsync(0)
    const over = again.dispose()
    await vi.advanceTimersByTimeAsync(10_000)
    await over

    build([regent()]).service.start()
    await vi.waitFor(() => { expect(children).toHaveLength(3) })
    await vi.advanceTimersByTimeAsync(1_000)
    expect(prompts(2)).toEqual([])
  })
})
