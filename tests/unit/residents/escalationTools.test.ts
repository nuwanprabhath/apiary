import { describe, expect, it, vi } from 'vitest'
import { toolsFor } from '../../../src/main/residents/mcp/tools'
import type { EscalationControl, ToolDeps } from '../../../src/main/residents/mcp/toolKit'
import type { ResidentSpace } from '../../../src/main/residents/residentSpace'

const ALL = toolsFor(['sessions.read', 'sessions.drive'])
const call = (name: string, args: unknown, control: EscalationControl | null) => {
  const t = ALL.find((x) => x.name === name)
  if (t === undefined) throw new Error(`no tool ${name}`)
  return t.call(args, { residentId: 'regent', space: {} as ResidentSpace }, { escalations: () => control } as unknown as ToolDeps)
}

describe('Regent\'s escalation tools', () => {
  it('are offered to a resident that may read and drive sessions', () => {
    expect(ALL.map((t) => t.name)).toEqual(expect.arrayContaining(['list_escalations', 'answer_escalation']))
  })

  it('answer_escalation says sent or queued, and relays a refusal as an error', async () => {
    const answer = vi.fn()
      .mockResolvedValueOnce({ ok: true, how: 'sent', title: 'Fix login\n\nThe whole first prompt, which named the session, goes on for a long while.' })
      .mockResolvedValueOnce({ ok: true, how: 'typed', title: 'Fix login' })
      .mockResolvedValueOnce({ ok: false, why: 'already answered' })
    const control: EscalationControl = { list: () => [], answer }
    expect(await call('answer_escalation', { id: 'e1', text: 'go' }, control)).toEqual({ text: 'Answered; sent to "Fix login…".', isError: false })
    expect((await call('answer_escalation', { id: 'e1', text: 'go' }, control)).text).toContain('mid-turn')
    expect(await call('answer_escalation', { id: 'e1', text: 'go' }, control)).toEqual({ text: 'already answered', isError: true })
    expect((await call('answer_escalation', { id: 'e1' }, control)).isError).toBe(true)
  })

  it('list_escalations defaults to the open ones', async () => {
    const list = vi.fn(() => [])
    expect((await call('list_escalations', {}, { list, answer: vi.fn() })).text).toBe('No escalations.')
    expect(list).toHaveBeenCalledWith('open')
    expect((await call('list_escalations', {}, null)).isError).toBe(true)
  })
})
