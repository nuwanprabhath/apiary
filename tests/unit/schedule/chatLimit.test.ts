/** The usage limit of an agent whose session file says nothing of it: its chat's last turn does. */
import { describe, expect, it, vi } from 'vitest'
import { emptyChatState, type ChatState, type TurnEnd } from '@shared/domain/chat'
import { PROVIDER_IDS, asSessionId, type ProviderId } from '@shared/domain/ids'
import { capabilitiesOf } from '@shared/providers'
import { atKnownLimit, createAutoContinue } from '../../../src/main/app/scheduleContainer'

const S = asSessionId('0199f0a2-7c1d-7e3f-8a4b-5c6d7e8f9a0b')
const MINUTE = 60_000
const NOW = Date.now()
const LIFTS = NOW + 60 * MINUTE

const stopped = (over: Partial<ChatState> = {}, ended: Partial<TurnEnd> = {}): ChatState => ({
  ...emptyChatState(S, 'codex'), status: 'idle', lastTurn: { durationMs: 1000, endedAt: NOW }, ended: { reason: 'quota', error: 'Limit', resetsAtMs: LIFTS, ...ended }, ...over,
})
const BUSY = stopped({ status: 'busy', ended: null })

function world(o: { on?: boolean; listed?: boolean; provider?: ProviderId } = {}) {
  const known = { listed: o.listed ?? true, chat: null as ChatState | null }
  const pending = new Map<string, number>()
  const { provider = 'codex' } = o
  let choicesChanged = (): void => {}
  const auto = createAutoContinue({
    schedules: {
      autoFor: (id: string) => (pending.has(id) ? { at: pending.get(id) } : undefined), autoSessions: () => [...pending.keys()],
      setAuto: (id: string, _text: string, at: number) => { if (!known.listed) return Promise.reject(new Error('Unknown session')); pending.set(id, at); return Promise.resolve() },
      cancelAuto: (id: string) => { pending.delete(id); return Promise.resolve() },
    } as never,
    store: { providers: { providerOf: () => provider } } as never, providers: { capabilities: capabilitiesOf },
    chat: { state: () => known.chat, onState: () => () => {} },
    settings: { get: () => ({ transcriptChat: false, newSessionsInChat: false, autoContinue: o.on ?? true, providerOptions: {} }), onChange: () => {} },
    library: { snapshot: () => ({ state: { chatSettings: {} } }), onChange: (listener) => { choicesChanged = listener } },
  })
  const hear = (chat: ChatState): Promise<void> => { known.chat = chat; return auto.chatChanged(chat) }
  /** What waits is looked at again. */
  const review = async (): Promise<void> => { choicesChanged(); await new Promise((resolve) => { setImmediate(resolve) }) }
  return { auto, pending, known, hear, review }
}

describe('auto continue in a chat that says when its limit lifts', () => {
  it('is armed two minutes after that, once however often the chat is heard', async () => {
    const w = world()
    await w.hear(stopped())
    expect([...w.pending]).toEqual([[S, LIFTS + 2 * MINUTE]])
    w.pending.clear()
    await w.hear(stopped({ contextUsed: 7 }))
    expect(w.pending.size).toBe(0)
  })

  it('is dropped when the person goes on, and armed again when that meets the limit too', async () => {
    const w = world()
    await w.hear(stopped())
    await w.hear(BUSY)
    expect(w.pending.size).toBe(0)
    await w.hear(stopped({ lastTurn: { durationMs: 1000, endedAt: NOW + 5 * MINUTE } }))
    expect(w.pending.size).toBe(1)
  })

  it.each<[string, ChatState]>([
    ['no time is known', stopped({}, { resetsAtMs: null })], ['the turn ended otherwise', stopped({}, { reason: 'failed' })], ['the time has passed', stopped({}, { resetsAtMs: NOW - 60 * MINUTE })],
  ])('is not armed when %s', async (_why, chat) => {
    const w = world()
    await w.hear(chat)
    expect(w.pending.size).toBe(0)
  })

  it('is not armed while it is off', async () => {
    const w = world({ on: false })
    await w.hear(stopped())
    expect(w.pending.size).toBe(0)
  })

  it('is tried again when its file is written, for a session that was not listed yet', async () => {
    const w = world({ listed: false })
    await w.hear(stopped())
    w.known.listed = true
    await w.auto.fileChanged(S, '/no/such/file.jsonl')
    expect(w.pending.size).toBe(1)
  })

  it.each(PROVIDER_IDS.filter((id) => !capabilitiesOf(id).accounts.limitReset))('is not armed for %s, which has none, and a pending one is dropped', async (provider) => {
    const w = world({ provider })
    await w.hear(stopped())
    expect(w.pending.size).toBe(0)
    w.pending.set(S, LIFTS)
    await w.review()
    expect(w.pending.size).toBe(0)
  })

  it('stays pending at a review for an agent that has it', async () => {
    const w = world()
    await w.hear(stopped())
    await w.review()
    expect(w.pending.size).toBe(1)
  })

  it('is left to the session file where that says it: two readings would each arm one', async () => {
    const w = world({ provider: 'claude' })
    await w.hear(stopped())
    expect(w.pending.size).toBe(0)
  })
})

describe('whether a session is at its limit', () => {
  const at = (provider: ProviderId, chat: ChatState | null, claudesReset: number | null) => atKnownLimit({
    store: { providers: { providerOf: () => provider }, getSession: () => null } as never,
    providers: { capabilities: capabilitiesOf }, accounts: { accountOf: () => 'main' } as never,
    usage: { limitResetsAt: vi.fn(() => claudesReset) }, chat: { state: () => chat },
  }, S)

  it('is what its chat says, until the limit lifts', () => {
    expect([at('codex', stopped(), null), at('codex', stopped({}, { resetsAtMs: NOW - 1 }), null), at('codex', null, null)]).toEqual([true, false, false])
  })

  it('is never another agent\'s limit', () => {
    expect([at('codex', null, LIFTS), at('claude', null, LIFTS)]).toEqual([false, true])
  })
})
