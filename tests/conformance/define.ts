import { describe, it } from 'vitest'
import { must } from '../fixtures/must'
import { CASES } from './cases'
import { GAPS, gate } from './gate'
import type { ProviderKit } from './kit'
import { inWorld } from './world'

/**
 * Every shared case for one provider. One file per provider, so each has a worker of its own. `untilFixed`: cases a
 * fault in the app fails, and the work that mends it; each turns red once it is mended. `only`: some of them, for a
 * stand-in that has passed the others in another shape.
 */
export function defineConformance(kit: ProviderKit, untilFixed: Record<string, string> = {}, only: readonly string[] | null = null): void {
  const gaps = { [kit.id]: { ...GAPS[kit.id], ...untilFixed } }
  describe(`a provider of sessions: ${kit.name}`, () => {
    for (const c of only === null ? CASES : only.map((id) => must(CASES.find((one) => one.id === id), `no case ${id}`))) {
      const verdict = gate(c, kit, gaps)
      if (verdict.kind === 'missing') {
        it(c.id, () => { throw new Error(verdict.why) })
        continue
      }
      const run = (): Promise<void> => inWorld([kit], (world) => verdict.body.run({ kit, world, fake: world.fakeOf(kit.id) }))
      const title = `${c.id}: ${verdict.body.says}`
      if (verdict.kind === 'gap') it.fails(`${title} (known gap: ${verdict.reason})`, run)
      else it(title, run)
    }
  })
}
