import { describe, expect, it, vi } from 'vitest'
import type { ProviderReadiness } from '@shared/domain/provider'
import { foundProgram, type Providers } from '../../../src/main/app/providersContainer'

function world() {
  let readiness: ProviderReadiness = 'checking'
  let version: string | null = null
  const listeners = new Set<() => void>()
  const registry = { state: () => ({ defaultProvider: 'claude', providers: [{ id: 'claude', readiness, version }] }) } as unknown as Providers['registry']
  const program = foundProgram('claude', { registry, onStateChanged: (l) => { listeners.add(l); return () => { listeners.delete(l) } } })
  return { program, listeners, say: (next: ProviderReadiness, at: string | null = null) => { readiness = next; version = at; for (const l of listeners) l() } }
}

describe('foundProgram', () => {
  it('is false until a look finds the program, and speaks only when what is known changes', () => {
    const { program, say, listeners } = world()
    const heard = vi.fn()
    const off = program.onFoundChanged(heard)
    expect(program.found()).toBe(false)
    say('checking')
    expect(heard).not.toHaveBeenCalled()
    say('not-found')
    expect([program.found(), heard.mock.calls.length]).toEqual([false, 1])
    say('ready')
    say('signed-out')
    expect([program.found(), heard.mock.calls.length]).toEqual([true, 2])
    say('not-found')
    expect([program.found(), heard.mock.calls.length]).toEqual([false, 3])
    off()
    expect(listeners.size).toBe(0)
  })

  it('says whether a look has ended and which version it found, and speaks when that is another', () => {
    const { program, say } = world()
    const heard = vi.fn()
    program.onFoundChanged(heard)
    expect([program.looked(), program.version()]).toEqual([false, null])
    say('ready', '2.1.300')
    expect([program.looked(), program.version(), heard.mock.calls.length]).toEqual([true, '2.1.300', 1])
    say('ready', '2.1.300')
    expect(heard).toHaveBeenCalledTimes(1)
    say('ready', '2.1.400')
    expect(heard).toHaveBeenCalledTimes(2)
  })
})
