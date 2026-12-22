import { describe, it, expect } from 'vitest'
import { replacedAtStart, SWAP_FRESH_MS, SWAP_WAIT_MS, type ReplacedAtStartDeps } from '../../src/main/update/replacedAtStart'

/** An old Apiary opened around an update's swap, with a clock that moves only as it sleeps. */
function start(over: Partial<ReplacedAtStartDeps> = {}) {
  let now = 1_000_000
  const began = now
  const deps: ReplacedAtStartDeps = {
    currentVersion: '1.118.1', handedOver: false,
    installedVersion: async () => '1.118.1', lastInstall: () => null, pendingRestart: () => null,
    now: () => now, sleep: async (ms) => { now += ms }, ...over,
  }
  return { run: () => replacedAtStart(deps), waited: () => now - began }
}
const pending = { to: '1.120.0', at: 1_000_000 }

describe('an old Apiary replaced while it starts', () => {
  it('hands over when the disk holds a newer version', async () => {
    expect(await start({ installedVersion: async () => '1.120.0' }).run()).toBe(true)
  })

  it('an ordinary start, or one older on disk, goes on at once', async () => {
    for (const version of ['1.118.1', '1.117.0', null]) {
      const s = start({ installedVersion: async () => version })
      expect(await s.run()).toBe(false)
      expect(s.waited()).toBe(0)
    }
  })

  it('never hands over twice, whatever is on disk', async () => {
    expect(await start({ handedOver: true, installedVersion: async () => '1.120.0' }).run()).toBe(false)
  })

  it('waits for a swap in progress and ends in the new version', async () => {
    let reads = 0
    const s = start({ pendingRestart: () => pending, installedVersion: async () => (++reads > 5 ? '1.120.0' : '1.118.1') })
    expect(await s.run()).toBe(true)
    expect(s.waited()).toBeGreaterThan(0)
  })

  it('stops waiting when the helper says it failed, and starts the old version', async () => {
    let asked = 0
    const s = start({ pendingRestart: () => pending, lastInstall: () => (++asked > 3 ? { version: '1.120.0', ok: false } : null) })
    expect(await s.run()).toBe(false)
    expect(s.waited()).toBeLessThan(SWAP_WAIT_MS)
  })

  it('gives up on a swap that never comes, and ignores a mark that is old or for this version', async () => {
    const s = start({ pendingRestart: () => pending })
    expect(await s.run()).toBe(false)
    expect(s.waited()).toBe(SWAP_WAIT_MS)
    for (const mark of [{ to: '1.120.0', at: 1_000_000 - SWAP_FRESH_MS }, { to: '1.118.1', at: 1_000_000 }]) {
      const other = start({ pendingRestart: () => mark })
      expect(await other.run()).toBe(false)
      expect(other.waited()).toBe(0)
    }
  })

  it('believes the helper only where the disk cannot be read: the same old bundle would start again', async () => {
    const lastInstall = () => ({ version: '1.120.0', ok: true })
    expect(await start({ lastInstall, installedVersion: async () => { throw new Error('no plist') } }).run()).toBe(true)
    expect(await start({ lastInstall }).run()).toBe(false)
  })
})
