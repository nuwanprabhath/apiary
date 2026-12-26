/** A side question ends with Apiary: left running it would go on using the person's plan. A note's case is `process/note-at-quit`. */
import { expect, it } from 'vitest'
import { talkedTo } from '../conformance/acts'
import { aliveOf, inWorld } from '../conformance/world'
import { claudeKit } from '../providers/claude/kit'

it('quitting while Claude answers a side question ends its program', () => inWorld([claudeKit], async (world) => {
  const fake = world.fakeOf('claude')
  const id = await talkedTo({ kit: claudeKit, world, fake })
  await world.c.chat.stop(id)
  fake.script([[{ hold: 'forever' }]])
  const answer = Promise.allSettled([world.c.chat.answerAside(id, 'What was that?')])
  await expect.poll(() => fake.received()).toContainEqual({ kind: 'holding', at: 'forever' })
  expect(aliveOf(fake)).toHaveLength(1)
  await world.quit()
  expect(aliveOf(fake)).toEqual([])
  await answer
}))
