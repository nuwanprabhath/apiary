import { must } from './support/must'
import { describe, it, expect } from 'vitest'
import { isRestorable, pruneEndedStarts, pruneStaleLive } from '../../src/main/windows/sessionLayoutRestore'
import type { WindowLayoutRecord } from '../../src/main/windows/sessionLayoutStore'

const bounds = { x: 0, y: 0, width: 1400, height: 900 }
const record: WindowLayoutRecord = {
  number: 1,
  bounds,
  hasLayout: true,
  layout: {
    preset: 'halves-h',
    panes: [
      {
        id: 'col-1',
        activeTab: 'sess-live',
        tabs: [
          { key: 'sess-live', view: 'terminal', shells: [], activeShell: null },
          { key: 'sess-gone', view: 'terminal', shells: [], activeShell: null },
        ],
      },
    ],
  },
  live: ['sess-live', 'sess-gone'],
}

describe('pruneStaleLive', () => {
  it('drops a live entry whose session no longer resolves, keeping the tab', () => {
    const pruned = pruneStaleLive(record, (id) => id === 'sess-live')
    expect(pruned.live).toEqual(['sess-live'])
    // The tab itself survives — it just won't be auto-resumed; the user can still open it.
    expect(must(pruned.layout.panes[0]).tabs.map((t) => t.key)).toEqual(['sess-live', 'sess-gone'])
  })

  it('drops every live entry when none resolve, without throwing', () => {
    const pruned = pruneStaleLive(record, () => false)
    expect(pruned.live).toEqual([])
  })

  it('is a no-op when every live entry still resolves', () => {
    const pruned = pruneStaleLive(record, () => true)
    expect(pruned).toEqual(record)
  })
})

describe('pruneEndedStarts', () => {
  const tab = (key: string) => ({ key, view: 'terminal' as const, shells: [], activeShell: null })
  const withTabs = (keys: string[], activeTab: string): WindowLayoutRecord => ({
    ...record, layout: { preset: 'single', panes: [{ id: 'col-1', activeTab, tabs: keys.map(tab) }] },
  })
  const paneOf = (r: WindowLayoutRecord) => must(r.layout.panes[0])

  it('drops the tab of a new terminal that ended before it had a session, and shows a neighbour', () => {
    const pane = paneOf(pruneEndedStarts(withTabs(['sess-a', 'new:1'], 'new:1'), () => false))
    expect(pane.tabs.map((t) => t.key)).toEqual(['sess-a'])
    expect(pane.activeTab).toBe('sess-a')
  })

  it('keeps one whose terminal still runs', () => {
    const before = withTabs(['sess-a', 'new:1'], 'new:1')
    expect(pruneEndedStarts(before, (id) => id === 'new:1')).toEqual(before)
  })

  it('leaves nothing to reopen of a window that held only such tabs', () => {
    expect(isRestorable(pruneEndedStarts(withTabs(['new:1'], 'new:1'), () => false))).toBe(false)
  })

  it('drops a pane left without tabs beside one that has some', () => {
    const pruned = pruneEndedStarts({
      ...record,
      layout: { preset: 'halves-h', panes: [
        { id: 'col-1', activeTab: 'new:1', tabs: [tab('new:1')] },
        { id: 'col-2', activeTab: 'sess-a', tabs: [tab('sess-a')] },
      ] },
    }, () => false)
    expect(pruned.layout).toEqual({ preset: 'halves-h', panes: [{ id: 'col-2', activeTab: 'sess-a', tabs: [tab('sess-a')] }] })
  })
})
