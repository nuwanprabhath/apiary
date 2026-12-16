import { must } from './support/must'
import { describe, it, expect, vi } from 'vitest'
import type { RemoteHost } from '@shared/domain/remote'
import { remoteSessionItems } from '../../src/main/app/remoteSessionMenu'

const host = (name: string, status: RemoteHost['status']): RemoteHost => ({ name, source: 'recent', status })
const none = (): void => undefined

describe('File → Open Remote Session', () => {
  it('lists each host from the cache with its state, then a separator, Remove Host and Other Host…', () => {
    const items = remoteSessionItems(
      [host('work-box', 'ready'), host('lab', 'off'), host('locked', 'refused'), host('gone', 'unreachable'), host('new', 'unknown')], none, none, none,
    )
    expect(items.map((i) => i.type === 'separator' ? '---' : i.label)).toEqual([
      'work-box', 'lab — remote access off', 'locked — login refused', 'gone — unreachable', 'new', '---', 'Remove Host', 'Other Host…',
    ])
  })

  it('shows only Other Host… when nothing is listed (no Remove Host)', () => {
    expect(remoteSessionItems([], none, none, none).map((i) => i.label)).toEqual(['Other Host…'])
  })

  it('connects to the chosen host, and Other Host… opens the dialog', () => {
    const open = vi.fn()
    const other = vi.fn()
    const items = remoteSessionItems([host('work-box', 'ready')], open, other, none)
    must(items[0]).click?.(null as never, undefined, null as never)
    must(items[3]).click?.(null as never, undefined, null as never)
    expect(open).toHaveBeenCalledWith('work-box')
    expect(other).toHaveBeenCalledTimes(1)
  })

  it('Remove Host lists the same hosts by name, and choosing one forgets it without connecting', () => {
    const open = vi.fn()
    const forget = vi.fn()
    const items = remoteSessionItems([host('work-box', 'unreachable'), host('lab', 'ready')], open, none, forget)
    const submenu = must(items.find((i) => i.label === 'Remove Host')).submenu as { label: string; click?: (...a: never[]) => void }[]
    expect(submenu.map((i) => i.label)).toEqual(['work-box', 'lab'])
    must(submenu[0]).click?.(null as never, undefined as never, null as never)
    expect(forget).toHaveBeenCalledWith('work-box')
    expect(open).not.toHaveBeenCalled()
  })
})
