/** What one holder keeps in this window: counts and sizes by name, never what is in them. */
export type Holding = Record<string, number>

const holders = new Set<() => Holding>()

/** Counts `report` in this window's memory log until the returned function is called. */
export function holdsMemory(report: () => Holding): () => void {
  holders.add(report)
  return () => { holders.delete(report) }
}

/** Every holder's figures, those of one name added up. */
export function heldNow(): Holding {
  const total: Holding = {}
  for (const report of holders) {
    for (const [name, n] of Object.entries(report())) total[name] = (total[name] ?? 0) + n
  }
  return total
}

/** The characters in every string inside `value`, so a transcript or a tree can be sized without copying it. */
export function charsIn(value: unknown): number {
  let chars = 0
  const left: unknown[] = [value]
  while (left.length > 0) {
    const next = left.pop()
    if (typeof next === 'string') chars += next.length
    else if (typeof next === 'object' && next !== null) for (const inner of Object.values(next)) left.push(inner)
  }
  return chars
}
