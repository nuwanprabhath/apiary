import { afterEach, describe, expect, it, vi } from 'vitest'
import { asSessionId } from '@shared/domain/ids'
import { ChatSession } from '../../src/main/chat/chatSession'
import { buildChatCommand } from '../../src/main/pty/resumeCommand'
import { cleanup, MODEL, newSession } from './liveClaude'

/**
 * A chat is busy from what claude prints, so a line that only looks like the start of a turn leaves its
 * working animation running for good: a model change did. Everything the window can change with no turn
 * running is changed here on the installed Claude Code, and the chat must stay idle. A new such control
 * gets its line below. Run by `npm run test:claude-compat`, never by default: it spends Haiku.
 */
const LIVE = process.env.APIARY_LIVE_CLAUDE === '1'
let chat: ChatSession | null = null

afterEach(async () => {
  await chat?.stop()
  chat = null
  cleanup()
})

describe.skipIf(!LIVE)('an idle chat on the installed Claude Code', () => {
  it('stays idle through a change of model, effort and permission mode', async () => {
    const s = newSession()
    const id = asSessionId(s.id)
    const session = new ChatSession(id, { command: buildChatCommand(id, { model: MODEL, fresh: true }), cwd: s.cwd, env: {} }, () => {})
    chat = session
    const settled = async (what: () => void): Promise<void> => vi.waitFor(what, { timeout: 60_000, interval: 100 })
    session.send('Reply with exactly the word: one')
    await settled(() => { expect(session.current.lastTurn).not.toBeNull() })

    const shown = session.current.live.length
    session.setModel('sonnet')
    await settled(() => { expect(session.current.model).toMatch(/sonnet/) })
    await settled(() => { expect(session.current.live.length, 'claude says the model changed').toBeGreaterThan(shown) })
    expect(session.current.status, 'after a model change').toBe('idle')

    session.setEffort('low')
    await settled(() => { expect(session.current.effort).toBe('low') })
    expect(session.current.status, 'after an effort change').toBe('idle')

    session.setPermissionMode('plan')
    await session.mcp({ kind: 'status' }) // answered after the change before it, so its lines are in
    expect(session.current.status, 'after a permission mode change').toBe('idle')
  }, 200_000)

  it('resumed after a background command was cut off, it ends its turn only with the answer to what was sent', async () => {
    const s = newSession()
    const id = asSessionId(s.id)
    const ends: string[] = []
    const run = (how: { fresh?: true }): ChatSession => {
      let busy = false
      const session = new ChatSession(id, { command: buildChatCommand(id, { model: MODEL, ...how, permissionMode: 'bypassPermissions' }), cwd: s.cwd, env: {} }, (state) => {
        if (busy && state.status === 'idle') ends.push(JSON.stringify(state.live.at(-1)?.blocks ?? null))
        busy = state.status === 'busy'
      })
      chat = session
      return session
    }
    const first = run({ fresh: true })
    first.send('Use the Bash tool with run_in_background true to run: sleep 300 . Then reply with exactly the word: started')
    await vi.waitFor(() => { expect(ends).toHaveLength(1) }, { timeout: 90_000, interval: 100 })
    expect(first.current.backgroundTasks).toHaveLength(1)
    await first.stop()

    ends.length = 0
    run({}).send('Reply with exactly the word: onward')
    await vi.waitFor(() => { expect(ends.join()).toContain('onward') }, { timeout: 90_000, interval: 100 })
    expect(ends).toHaveLength(1)
  }, 200_000)
})
