import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { costOf, evenParts } from '../component/evenShards'

const FOLDER = join(import.meta.dirname, '../component')
const files = readdirSync(FOLDER, { recursive: true, encoding: 'utf8' }).filter((f) => f.endsWith('.test.tsx'))
  .map((path) => ({ path, cost: costOf(readFileSync(join(FOLDER, path), 'utf8'), path.startsWith('ui/')) }))
const paths = (parts: { path: string }[][]): string[][] => parts.map((part) => part.map((f) => f.path))

describe('the component tests on several machines', () => {
  it('runs every file on one machine, and on the same one whatever order the files come in', () => {
    const parts = paths(evenParts(files, 5))
    expect(parts.flat().sort()).toEqual(files.map((f) => f.path).sort())
    expect(paths(evenParts([...files].reverse(), 5))).toEqual(parts)
  })

  it('gives no machine much more to do than another', () => {
    const costs = evenParts(files, 5).map((part) => part.reduce((sum, f) => sum + f.cost, 0))
    expect(Math.max(...costs) / Math.min(...costs)).toBeLessThan(1.1)
  })

  it('counts a UI state as more than a test, and a test for each row of a list as many', () => {
    const one = "it('a', () => {})"
    expect(costOf(one, false)).toBeLessThan(costOf("it('a', async () => { await reviewUi('a') })", true))
    expect(costOf(one, false) * 5).toBeLessThan(costOf(`for (const state of STATES) {\n  ${one}\n}`, false))
  })
})
