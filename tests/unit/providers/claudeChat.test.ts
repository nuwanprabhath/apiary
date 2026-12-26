/** Claude's chat part, and the manager's side of a provider that picks its own session ids. */
import { describe, expect, it } from 'vitest'
import { emptyChatState } from '@shared/domain/chat'
import { asSessionId } from '@shared/domain/ids'
import { ChatManager } from '../../../src/main/chat/chatManager'
import { createClaudeChat } from '../../../src/main/chat/claudeChat'
import type { ChatEngine, ChatRequest, ProviderChat } from '../../../src/main/providers/types'
import { stubAccounts } from '../../fixtures/launchAccounts'

const MADE = asSessionId('22222222-2222-4222-8222-222222222222')
const nothing = { changed: () => {}, moved: () => {} }

/** A chat part whose `create` waits until the test answers it. */
function slow() {
  let running = true
  let stops = 0
  const engine = {
    sessionId: MADE, pid: null,
    get running() { return running },
    get current() { return emptyChatState(MADE, 'antigravity') },
    stop: async () => { running = false; stops += 1 },
  } as ChatEngine
  let answer: () => void = () => {}
  const part: ProviderChat = {
    open: () => engine,
    create: (_request, sink) => new Promise((resolve) => {
      // A program may report before it has answered with the session.
      sink.changed(engine.current)
      answer = () => { resolve(engine) }
    }),
  }
  const heard: unknown[] = []
  const manager = new ChatManager({ chatOf: () => part, accounts: stubAccounts(), onChange: (state) => { heard.push(state) } })
  return { manager, heard, answer: () => { answer() }, stops: () => stops, running: () => running }
}

describe('a provider that picks its own ids', () => {
  it('gives nobody the id until it has made the session', async () => {
    const { manager, heard, answer } = slow()
    const started = manager.create('antigravity', '/w', {}, null)
    expect([manager.has(MADE), manager.state(MADE), heard]).toEqual([false, null, []])
    answer()
    await expect(started).resolves.toMatchObject({ sessionId: MADE })
    expect(manager.has(MADE)).toBe(true)
  })

  it('leaves no process when Apiary quits before the session is made', async () => {
    const { manager, answer, stops, running } = slow()
    const refused = manager.create('antigravity', '/w', {}, null).then(() => 'started', (e: unknown) => String(e))
    const stopped = manager.stopAll()
    answer()
    await stopped
    await expect(refused).resolves.toContain('closing')
    expect([stops(), running(), manager.has(MADE)]).toEqual([1, false, false])
  })
})

describe('Claude\'s chat', () => {
  it('takes the id it is given, and starts only under an account', () => {
    const chat = createClaudeChat({ claudeBin: () => undefined, accounts: stubAccounts(), spawn: () => { throw new Error('must not start') } })
    expect(chat.create).toBeNull()
    const request: ChatRequest = { sessionId: MADE, fresh: true, forkOf: null, cwd: '/w', account: null, policy: null, extra: null, options: {} }
    expect(() => chat.open(request, nothing)).toThrow('under an account')
  })
})
