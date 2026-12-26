import { describe, expect, it, vi } from 'vitest'
import { asSessionId, type ProviderId } from '@shared/domain/ids'
import { emptyChatState, type ChatState } from '@shared/domain/chat'
import { unaskedText, sessionInUse, type OwnSurfaces, type SessionInUseDeps } from '../../src/main/chat/sessionInUse'
import type { ProviderAdapter } from '../../src/main/providers/types'
import { runningNow, runs } from '../fixtures/running'

const ID = asSessionId('aaaaaaaa-0000-4000-8000-000000000001')

interface World {
  provider?: ProviderId
  chat?: Partial<ChatState>
  opening?: boolean
  terminals?: string[]
  starting?: boolean
  /** Its chat is being ended for a terminal. */
  toTerminal?: boolean
  newTerminal?: ProviderId
  outside?: boolean | 'cannot-tell'
  /** Its processes never say which conversation they are on. */
  blind?: boolean
  /** A process of Apiary's own that no chat and no terminal holds. */
  running?: boolean
}

/** What a person or a purge is told. */
const said = async (own: OwnSurfaces, deps: SessionInUseDeps, how?: { endIdleChat?: boolean; anyway?: boolean }): Promise<string | null> => {
  const use = await sessionInUse(own, deps, ID, how)
  return use === null ? null : unaskedText(use)
}

function setup(world: World = {}) {
  const provider = world.provider ?? 'claude'
  let chat = world.chat === undefined ? null : { ...emptyChatState(ID, provider), status: 'idle' as const, ...world.chat }
  const stop = vi.fn(async () => { chat = null })
  const own = { holds: () => chat !== null, isOpening: () => world.opening === true, opensTerminal: () => world.toTerminal === true, terminalsOf: () => world.terminals ?? [], stop }
  const deps = {
    chats: { state: () => chat },
    terminals: { holds: () => world.starting === true },
    providers: { ofSession: () => ({ id: provider, seesProcesses: world.blind !== true }) as unknown as ProviderAdapter },
    conversations: { newTerminalOn: async () => world.newTerminal ?? null },
    running: { look: async () => runningNow(world.outside === 'cannot-tell' ? null : [
      ...(world.outside === true ? [runs(ID)] : []), ...(world.running === true ? [runs(ID, { own: true })] : []),
    ]) },
  } satisfies SessionInUseDeps
  return { stop, deps, own, ask: (endIdleChat = false, anyway = false) => said(own, deps, { endIdleChat, anyway }) }
}

const task = { taskId: 't', taskType: 'local_bash', description: 'x' } as unknown as NonNullable<ChatState['backgroundTasks']>[number]

/** Everything that makes a chat one that is doing something. */
const WORKING: [string, World][] = [
  ['a turn', { chat: { status: 'busy' } }],
  ['a start', { chat: { status: 'starting' } }],
  ['one being opened', { chat: {}, opening: true }],
  ['a permission question', { chat: { permissions: [{ requestId: 'r' }] as unknown as ChatState['permissions'] } }],
  ['a form', { chat: { elicitations: [{ requestId: 'r' }] as unknown as ChatState['elicitations'] } }],
  ['a queued message', { chat: { queued: [{ id: 'q' }] as unknown as ChatState['queued'] } }],
  ['a background task', { chat: { backgroundTasks: [task] } }],
]

describe('sessionInUse', () => {
  it('is null when nothing has the conversation', async () => {
    expect(await setup().ask()).toBeNull()
  })

  it.each(['claude', 'antigravity'] as const)('refuses every way %s can have it, by name and with what to do', async (provider) => {
    const name = provider === 'claude' ? 'Claude' : 'Antigravity'
    const cases: [World, RegExp][] = [
      [{ chat: {} }, /open in an Apiary chat with/],
      [{ terminals: ['new:33333333-3333-4333-8333-333333333333'] }, /open in an Apiary terminal .*Quit .* in that terminal/],
      [{ starting: true }, /open in an Apiary terminal .*Quit .* in that terminal/],
      [{ chat: {}, toTerminal: true }, /open in an Apiary terminal .*Quit .* in that terminal/],
      [{ outside: true }, /is still running this conversation outside Apiary\. Close it there/],
      [{ running: true }, /still running this conversation\. Close it/],
    ]
    for (const [world, words] of cases) {
      const why = await setup({ ...world, provider }).ask()
      expect(why).toMatch(words)
      expect(why).toContain(name)
      expect(why).not.toMatch(/restart/i)
    }
  })

  it.each(['claude', 'antigravity'] as const)('ends a %s chat that only waits, when the person asked', async (provider) => {
    const { ask, stop } = setup({ provider, chat: { backgroundTasks: [] } })
    expect(await ask(true)).toBeNull()
    expect(stop).toHaveBeenCalledWith(ID)
  })

  it('never ends a chat otherwise', async () => {
    const { ask, stop } = setup({ chat: {} })
    expect(await ask()).not.toBeNull()
    expect(stop).not.toHaveBeenCalled()
  })

  it.each(WORKING)('leaves a chat with %s, and says to stop it or wait', async (_what, world) => {
    const { ask, stop } = setup(world)
    expect(await ask(true)).toBe('Claude is still working on this conversation. Stop it or wait for it to finish, then try again.')
    expect(stop).not.toHaveBeenCalled()
  })

  it('does not end the chat of a conversation something else has too', async () => {
    const { ask, stop } = setup({ chat: {}, outside: true })
    expect(await ask(true)).toContain('outside Apiary')
    expect(stop).not.toHaveBeenCalled()
  })

  it('says that it is in a shell tab, where the person can close it', async () => {
    const { ask, deps, own } = setup({ provider: 'antigravity' })
    expect(await ask()).toBeNull()
    const running = { look: async () => runningNow([runs(ID, { where: 'a shell tab in Apiary' })]) }
    expect(await said(own, { ...deps, running })).toBe('Antigravity is still running this conversation in a shell tab in Apiary. Close it there, then try again.')
  })

  it('looks once, and once more only after ending a chat', async () => {
    for (const [world, looks] of [[{}, 1], [{ chat: {} }, 2]] as const) {
      const { deps, own } = setup(world)
      const look = vi.fn(async () => runningNow())
      await sessionInUse(own, { ...deps, running: { look } }, ID, { endIdleChat: true })
      expect(look).toHaveBeenCalledTimes(looks)
    }
  })

  it('does not take "cannot tell" for "not running", and ends no chat for it', async () => {
    const { ask, stop } = setup({ provider: 'antigravity', chat: {}, outside: 'cannot-tell' })
    expect(await ask(true)).toMatch(/could not check just now whether Antigravity has this conversation open.*Try again/)
    expect(stop).not.toHaveBeenCalled()
  })

  it('goes on for a person who was told that nobody can tell, but not over what is known', async () => {
    const idle = setup({ chat: {}, outside: 'cannot-tell' })
    expect(await idle.ask(true, true)).toBeNull()
    expect(idle.stop).toHaveBeenCalledWith(ID)
    expect(await setup({ chat: { status: 'busy' }, outside: 'cannot-tell' }).ask(true, true)).toContain('still working')
    expect(await setup({ terminals: ['t'], outside: 'cannot-tell' }).ask(true, true)).toContain('Apiary terminal')
    expect(await setup({ outside: true }).ask(true, true)).toContain('outside Apiary')
  })

  it('says that a chat works before it says that it cannot tell', async () => {
    expect(await setup({ chat: { status: 'busy' }, outside: 'cannot-tell' }).ask(true)).toContain('still working')
  })

  it('does not hold back for ever what an agent can never tell', async () => {
    expect(await setup({ provider: 'antigravity', outside: 'cannot-tell', blind: true }).ask()).toBeNull()
  })

  it('refuses one a new terminal may turn out to be on, naming that terminal\'s agent', async () => {
    expect(await setup({ provider: 'antigravity', newTerminal: 'antigravity' }).ask()).toMatch(/may be open in the new Antigravity terminal/)
  })

  it('sees a chat opened while it was looking', async () => {
    const { deps, own } = setup({ provider: 'antigravity' })
    let opened = false
    const running = { look: async () => { opened = true; return runningNow() } }
    expect(await said({ ...own, holds: () => opened }, { ...deps, running })).toContain('Apiary chat with Antigravity')
  })
})
