import { expect, it, onTestFinished, vi } from 'vitest'
import { antigravityKit } from '../providers/antigravity/kit'
import { readsOf, received, rowOf } from './acts'
import { defineConformance } from './define'
import { newTerminal, sessionIn, statusOf, typeIn } from './terminals'
import { inWorld } from './world'

defineConformance(antigravityKit)

it('a new terminal is on its session, with its title, while its first answer is still being written', async () => {
  await inWorld([antigravityKit], async (world) => {
    const fake = world.fakeOf(antigravityKit.id)
    fake.script([[{ hold: 'turn' }, { say: 'At last.' }]])
    const ptyId = await newTerminal(world, antigravityKit)
    typeIn(world, ptyId, 'Take your time')
    await expect.poll(() => received(fake, 'holding')).toHaveLength(1)
    await expect.poll(() => statusOf(world, ptyId)).toBe('running')

    // Later in the same turn, without waiting for it.
    const real = Date.now.bind(Date)
    const clock = vi.spyOn(Date, 'now').mockImplementation(() => real() + 5000)
    onTestFinished(() => { clock.mockRestore() })
    const id = await sessionIn(world, ptyId)
    expect(rowOf(world, id)?.title).toBe('Take your time')
    expect(await statusOf(world, ptyId)).toBe('running')

    fake.release('turn')
    await expect.poll(() => statusOf(world, ptyId)).toBe('idle')
    await expect.poll(() => readsOf(world, id)).toContain('At last.')
  })
})
