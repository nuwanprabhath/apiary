import { must } from './support/must'
import { describe, it, expect, vi } from 'vitest'
import { closedWindowItems } from '../../src/main/app/closedWindowsMenu'
import type { ClosedWindowRecord } from '../../src/main/windows/sessionLayoutStore'

const tab = (key: string) => ({ key, view: 'transcript' as const, shells: [], activeShell: null })
const closed = (closedAt: number, keys: string[][], active: (string | null)[]): ClosedWindowRecord => ({
  number: 2, closedAt, live: [], hasLayout: true, bounds: { x: 0, y: 0, width: 800, height: 600 },
  layout: { preset: 'halves-h', panes: keys.map((k, i) => ({ id: `col-${i}`, tabs: k.map(tab), activeTab: active[i] ?? null })) },
})
const titles: Record<string, string> = { a: 'Fix the login bug', b: 'Scout', c: 'A title far too long to show whole in a menu line' }
const titleOf = (key: string): string | null => titles[key] ?? null
const at = (ms: number): string => `t${ms}`

describe('File → Reopen Closed Window', () => {
  it('names each window by its active tab and how many more it had, newest first, with when it closed', () => {
    const items = closedWindowItems([
      closed(20, [['a', 'b'], ['x']], ['b', 'x']),
      closed(10, [['c']], [null]),
      closed(5, [['zz', 'a']], ['gone']),
    ], titleOf, () => undefined, at)
    expect(items.map((i) => i.label)).toEqual([
      'Scout + 2 more tabs — t20',
      'A title far too long to show whole in a… — t10',
      'Untitled tab + 1 more tab — t5',
    ])
  })

  it('shows one disabled line when nothing was closed', () => {
    expect(closedWindowItems([], titleOf, () => undefined)).toEqual([{ label: 'No recently closed windows', enabled: false }])
  })

  it('reopens the window chosen', () => {
    const reopen = vi.fn()
    const items = closedWindowItems([closed(20, [['a']], ['a']), closed(10, [['b']], ['b'])], titleOf, reopen, at)
    must(items[1]).click?.(null as never, undefined, null as never)
    expect(reopen).toHaveBeenCalledWith(10)
  })
})
