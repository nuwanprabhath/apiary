import { describe, expect, it } from 'vitest'
import type { ChatState } from '@shared/domain/chat'
import { asSessionId } from '@shared/domain/ids'
import { must } from '../fixtures/must'
import { marksLost } from '../providers/installFake'
import { openCodeKit } from '../providers/opencode/kit'
import { nativeOf, readsOf } from './acts'
import { defineConformance } from './define'
import { newTerminal } from './terminals'
import { inWorld } from './world'

defineConformance(openCodeKit)

describe('an OpenCode terminal closed before a word was said', () => {
  it('opens in a chat as a new, empty conversation', async () => {
    await inWorld([openCodeKit], async (world) => {
      const id = asSessionId(await newTerminal(world, openCodeKit))
      world.c.service.pty.kill(id)
      await expect.poll(() => world.c.service.pty.has(id)).toBe(false)
      // OpenCode makes a session with its first message, so it has none under that id.
      marksLost(world.fakeOf(openCodeKit.id), nativeOf(world, id))
      await world.c.chat.start(id, { takeOver: false })
      world.c.chat.send(id, 'Hello')
      const now = (): ChatState => must(world.states.at(-1), 'no chat')
      await expect.poll(() => now().lastTurn).not.toBeNull()
      expect(now()).toMatchObject({ status: 'idle', error: null, previousSessionId: id })
      expect(await readsOf(world, now().sessionId)).toBe('Hello\nHeard: Hello')
    })
  })
})
