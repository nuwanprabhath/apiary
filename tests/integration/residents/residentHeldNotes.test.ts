import { describe, expect, it, vi } from 'vitest'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { asSessionId } from '@shared/domain/ids'
import { recordWorld } from '../../fixtures/regentRecord'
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

  it('naming a message a session never received, and still waiting when Apiary quits, arrives once: the record does not tell it again', async () => {
    vi.setSystemTime(FRIDAY(10))
    const S = asSessionId('11111111-1111-4111-8111-111111111111')
    const file = join(mkdtempSync(join(tmpdir(), 'apiary-kept-')), 'regent-sessions.json')
    const first = build([regent()]).service
    first.start()
    const told = (service: typeof first) => vi.fn((label: string, text: string) => { service.outside.note('regent', { label, text }); return true })
    const world = recordWorld({ file, now: Date.now })
    const firstTell = told(first)
    world.record.messages.start(firstTell)
    await first.send('regent', 'a question of mine')
    await vi.waitFor(() => { expect(prompts(0)).toHaveLength(1) })
    takes(0, 'a question of mine')
    world.send(S, 'run the tests again')
    world.chatIs(S, { status: 'exited' })
    await vi.advanceTimersByTimeAsync(0)
    expect(firstTell).toHaveBeenCalledOnce()
    expect(prompts(0)).toHaveLength(1)
    const gone = first.dispose()
    await vi.advanceTimersByTimeAsync(10_000)
    await gone

    const again = build([regent()]).service
    again.start()
    const secondTell = told(again)
    recordWorld({ file, now: Date.now }).record.messages.start(secondTell)
    await vi.waitFor(() => { expect(prompts(1)).toHaveLength(1) })
    await vi.advanceTimersByTimeAsync(1_000)
    expect(prompts(1)).toHaveLength(1)
    expect(prompts(1)[0]?.split('run the tests again')).toHaveLength(2)
    expect(secondTell).not.toHaveBeenCalled()
  })
})
