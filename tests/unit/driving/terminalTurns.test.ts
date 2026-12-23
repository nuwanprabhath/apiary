import { describe, expect, it, vi } from 'vitest'
import { asSessionId, type SessionId } from '@shared/domain/ids'
import { TerminalTurns, TURN_POLL_MS, turnStatusOf, type EndedTurn, type TurnStatus } from '../../../src/main/driving/terminalTurns'

const S = asSessionId('11111111-1111-4111-8111-111111111111')
const TURN: EndedTurn = { text: 'All done.', backgroundTasks: 1, interrupted: false }

function setup() {
  let now = 0
  let following: SessionId[] = [S]
  let status: TurnStatus | undefined
  const ended = vi.fn()
  const endedTurn = vi.fn(async () => TURN)
  const turns = new TerminalTurns({
    following: () => following, endedTurn, ended, now: () => now,
    statuses: async () => (status === undefined ? new Map() : new Map([[S, status]])),
  })
  /** One look at each status in turn, a poll apart. */
  const see = async (...statuses: (TurnStatus | undefined)[]): Promise<void> => {
    for (const s of statuses) { status = s; await turns.look(); now += TURN_POLL_MS }
  }
  return { turns, see, ended, endedTurn, follow: (ids: SessionId[]) => { following = ids } }
}

describe('TerminalTurns', () => {
  it('reports a turn once, when the session is still idle at the next look', async () => {
    const t = setup()
    await t.see('busy', 'idle')
    expect(t.ended).not.toHaveBeenCalled()
    await t.see('idle', 'idle', 'idle')
    expect(t.ended).toHaveBeenCalledExactlyOnceWith(S, TURN)
  })

  it('an idle moment between two turns is not an end', async () => {
    const t = setup()
    await t.see('busy', 'idle', 'busy', 'idle', 'busy')
    expect(t.ended).not.toHaveBeenCalled()
    await t.see('idle', 'idle')
    expect(t.ended).toHaveBeenCalledTimes(1)
  })

  it('says nothing of a turn already over at the first look', async () => {
    const t = setup()
    await t.see('idle', 'idle', 'idle')
    expect(t.ended).not.toHaveBeenCalled()
    expect(t.turns.busy(S)).toBe(false)
  })

  it('a permission prompt is part of its turn', async () => {
    const t = setup()
    await t.see('busy', null, null, 'busy', 'idle', 'idle')
    expect(t.ended).toHaveBeenCalledTimes(1)
  })

  it('a turn that leaves a background command running is over', async () => {
    const t = setup()
    await t.see(...(['busy', 'shell', 'shell'] as const).map(turnStatusOf))
    expect(t.ended).toHaveBeenCalledExactlyOnceWith(S, TURN)
  })

  it('lets a session go when a chat takes it over, and starts afresh when it comes back', async () => {
    const t = setup()
    await t.see('busy', 'idle')
    t.follow([])
    await t.see('idle')
    t.follow([S])
    await t.see('idle', 'idle', 'idle')
    expect(t.ended).not.toHaveBeenCalled()
  })

  it('drops the end when a chat took the session over while its transcript was read', async () => {
    const t = setup()
    t.endedTurn.mockImplementation(async () => { t.follow([]); return TURN })
    await t.see('busy', 'idle', 'idle')
    expect(t.endedTurn).toHaveBeenCalledTimes(1)
    expect(t.ended).not.toHaveBeenCalled()
  })

  it('rides out one look that cannot read the session, and forgets one that is gone', async () => {
    const t = setup()
    await t.see('busy', undefined, 'idle', 'idle')
    expect(t.ended).toHaveBeenCalledTimes(1)
    await t.see('busy', undefined, undefined, undefined, 'idle', 'idle')
    expect(t.ended).toHaveBeenCalledTimes(1)
  })

  it('a failed look is not an error for the caller', async () => {
    const t = setup()
    t.endedTurn.mockRejectedValueOnce(new Error('unreadable'))
    await expect(t.see('busy', 'idle', 'idle')).resolves.toBeUndefined()
  })
})
