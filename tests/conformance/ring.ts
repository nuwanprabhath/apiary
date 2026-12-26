import { describe, it } from 'vitest'
import type { BesideCase } from './cases/beside'
import type { ProviderKit } from './kit'
import { inWorld } from './world'

/**
 * The pairs a case is run on: each kit with the next one, the last with the first, so every kit is once in each place
 * however many there are.
 */
export function ringOf(all: readonly ProviderKit[], { needs, alike }: Pick<BesideCase, 'needs' | 'alike'>): { one: ProviderKit; other: ProviderKit }[] {
  const kits = all.filter(needs ?? (() => true))
  if (kits.length < 2) throw new Error('Two agents side by side need two kits')
  const firsts = alike === true && kits.length === 2 ? kits.slice(0, 1) : kits
  return firsts.map((one, i) => ({ one, other: kits[(i + 1) % kits.length] ?? one }))
}

/** Every case about two agents, around the ring of the kits that can do what it needs. The others are there, switched off. */
export function defineBeside(cases: readonly BesideCase[], kits: readonly ProviderKit[]): void {
  describe.each(cases)('$id: $says', ({ run, ...of }) => {
    it.each(ringOf(kits, of))('$one.name, beside $other.name', async ({ one, other }) => {
      await inWorld([one, other], (world) => {
        const stage = (kit: ProviderKit) => ({ kit, world, fake: world.fakeOf(kit.id) })
        return run({ world, one: stage(one), other: stage(other) })
      }, kits)
    })
  })
}
