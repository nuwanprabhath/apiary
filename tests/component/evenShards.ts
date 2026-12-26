import { readFileSync } from 'node:fs'
import { BaseSequencer, type TestSpecification } from 'vitest/node'

/**
 * What a test file costs, counted from its source: a UI state checked at every width and theme is worth several
 * tests. Vitest deals files by a hash of their path, and one machine of five then ran 2.5 times as long as another.
 */
export function costOf(source: string, isScenario: boolean): number {
  const reviews = source.match(/\breviewUi\(/g)?.length ?? 0
  const tests = source.match(/\bit(?:\.each|\.for)?\(/g)?.length ?? 0
  return 0.3 + reviews * 2 + tests * (isScenario ? 1 : 0.4)
}

/** `files` in `count` parts of about equal cost: the dearest first, each to the part that has the least. */
export function evenParts<T extends { path: string; cost: number }>(files: readonly T[], count: number): T[][] {
  const parts = Array.from({ length: count }, (): { cost: number; files: T[] } => ({ cost: 0, files: [] }))
  const dearestFirst = [...files].sort((a, b) => b.cost - a.cost || (a.path < b.path ? -1 : 1))
  for (const file of dearestFirst) {
    const least = parts.reduce((a, b) => (b.cost < a.cost ? b : a))
    least.files.push(file)
    least.cost += file.cost
  }
  return parts.map((part) => part.files)
}

/** `--shard=1/5` of the component tests, dealt by cost. */
export class EvenShards extends BaseSequencer {
  override shard(specs: TestSpecification[]): Promise<TestSpecification[]> {
    const { shard } = this.ctx.config
    if (shard === undefined) return Promise.resolve(specs)
    const files = specs.map((spec) => ({ spec, path: spec.moduleId, cost: costOf(readFileSync(spec.moduleId, 'utf8'), spec.moduleId.includes('/component/ui/')) }))
    return Promise.resolve((evenParts(files, shard.count)[shard.index - 1] ?? []).map(({ spec }) => spec))
  }
}
