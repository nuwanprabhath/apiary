/** `agy` says at once that it is in a new mode, and goes on in the old one until its turn ends (seen with 1.6.4). */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ChatPermissionMode } from '@shared/domain/chat'
import { asSessionId } from '@shared/domain/ids'
import { createAntigravityChat } from '../../../src/main/providers/antigravity/chat'
import { must } from '../../fixtures/must'
import { AGY_ID, antigravityDeps, ScriptedAgy } from '../../fixtures/scriptedAgy'

const settle = async (): Promise<void> => { await vi.advanceTimersByTimeAsync(0) }

async function chatIn(permissionMode: ChatPermissionMode, agy = new ScriptedAgy()) {
  const create = must(createAntigravityChat(antigravityDeps(agy).deps).create, 'create')
  const pending = create(
    { cwd: '/work', account: null, policy: null, extra: null, options: { permissionMode }, forkOf: null, named: asSessionId },
    { changed: () => {}, moved: () => {} }, new AbortController().signal,
  )
  await settle()
  const engine = await pending
  const ask = async (id: string, name: string, kind: string, args: Record<string, string>): Promise<void> => {
    agy.say({ id, method: 'session/request_permission', params: {
      sessionId: AGY_ID, toolCall: { toolCallId: id, name, kind, args, status: 'pending', title: name },
      options: [{ optionId: 'allow', kind: 'allow_once' }, { optionId: 'deny', kind: 'reject_once' }],
    } })
    await settle()
  }
  return {
    engine, agy,
    read: (id: string) => ask(id, 'read_file', 'read', { Path: `/other/${id}.ts` }),
    command: (id: string) => ask(id, 'run_command', 'execute', { CommandLine: 'cat x' }),
    change: async (mode: ChatPermissionMode) => { engine.setPermissionMode(mode); await settle() },
    cards: () => engine.current.permissions.map((p) => p.toolName),
    answered: (id: string) => agy.answerTo(id)?.result,
    said: () => JSON.stringify(engine.current.live),
  }
}

const ALLOWED = { outcome: { outcome: 'selected', optionId: 'allow' } }

beforeEach(() => { vi.useFakeTimers() })
afterEach(() => { vi.useRealTimers() })

describe('Auto chosen while a turn runs', () => {
  it('answers the reads that wait and those still to come, and leaves everything else to the person', async () => {
    const chat = await chatIn('manual')
    chat.engine.send('go')
    await chat.read('r1')
    await chat.command('c1')
    expect(chat.cards()).toEqual(['Read', 'Bash'])

    await chat.change('auto')
    expect(chat.answered('r1')).toEqual(ALLOWED)
    await chat.read('r2')
    expect(chat.answered('r2')).toEqual(ALLOWED)
    await chat.command('c2')
    expect(chat.cards()).toEqual(['Bash', 'Bash'])
    expect(chat.answered('c1')).toBeUndefined()
    expect(chat.said()).toContain('starts when this reply has ended')
  })

  it('ends with the turn, and with a stricter mode', async () => {
    const chat = await chatIn('manual')
    chat.engine.send('go')
    await chat.change('auto')
    await chat.change('manual')
    await chat.read('r1')
    expect(chat.cards()).toEqual(['Read'])

    await chat.change('auto')
    expect(chat.cards()).toEqual([])
    chat.agy.endTurn()
    await settle()
    chat.engine.send('again')
    await chat.read('r2')
    expect(chat.cards()).toEqual(['Read'])
  })

  it('allows nothing when agy does not take the mode', async () => {
    const chat = await chatIn('manual', new ScriptedAgy({
      'session/set_mode': (m, a) => { if (m.params?.modeId === 'default') a.result(m, {}); else a.error(m, -32602, 'unknown mode') },
    }))
    chat.engine.send('go')
    await chat.read('r1')
    await chat.change('auto')
    expect(chat.cards()).toEqual(['Read'])
    expect(chat.said()).not.toContain('starts when')
  })
})

describe('another mode chosen while a turn runs', () => {
  it('says that agy goes on as before, and how to end that', async () => {
    const chat = await chatIn('auto')
    chat.engine.send('go')
    await chat.change('manual')
    expect(chat.said()).toContain('Manual')
    expect(chat.said()).toContain('Press Stop')
  })

  it('says nothing between turns, nor for the mode the turn is in', async () => {
    const chat = await chatIn('auto')
    await chat.change('manual')
    chat.engine.send('go')
    await chat.change('manual')
    expect(chat.said()).not.toContain('starts when')
  })
})
