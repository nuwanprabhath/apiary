import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { log } from '../../../src/main/log/logger'

vi.mock('electron', () => ({ BrowserWindow: { getAllWindows: () => [] } }))

const { shutdownApp } = await import('../../../src/main/app/shutdown')
const { stopInOrder } = await import('../../../src/main/app/stopOrder')

/** Never settles, as a Slack request nobody answers or a resident that will not end. */
const never = (): Promise<never> => new Promise<never>(() => {})
const fails = (): never => { throw new Error('boom') }

function parts(over: Partial<Parameters<typeof shutdownApp>[0]> = {}) {
  const service = { dispose: vi.fn(async () => {}) }
  const knowledge = { close: vi.fn() }
  const quit: Parameters<typeof shutdownApp>[0] = {
    service, knowledge,
    snapshot: async () => {}, stops: {}, layout: { coordinator: null, store: null },
    sessionWatcher: null, disposeIpc: null, disposeRemote: null, disposeBackground: null,
    ...over,
  }
  return { quit, service, knowledge }
}

/** Whether `work` ends within a minute of fake time. */
async function ends(work: Promise<void>): Promise<boolean> {
  let done = false
  void work.then(() => { done = true })
  await vi.advanceTimersByTimeAsync(60_000)
  return done
}

describe('quit', () => {
  beforeEach(() => { vi.useFakeTimers() })
  afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks() })

  it('closes the terminals and the database when every step before them never finishes', async () => {
    const warn = vi.spyOn(log, 'warn')
    const p = parts({ snapshot: never, disposeRemote: never, disposeBackground: never })

    expect(await ends(shutdownApp(p.quit))).toBe(true)

    expect(p.service.dispose).toHaveBeenCalled()
    expect(p.knowledge.close).toHaveBeenCalled()
    expect(warn.mock.calls.map((c) => c[2]?.step)).toEqual(['work log', 'remote access', 'background work'])
  })

  it('carries on past a step that throws', async () => {
    const p = parts({ stops: { updater: fails }, sessionWatcher: { dispose: fails }, disposeIpc: fails, layout: { coordinator: null, store: { flush: fails } } })

    expect(await ends(shutdownApp(p.quit))).toBe(true)

    expect(p.service.dispose).toHaveBeenCalled()
    expect(p.knowledge.close).toHaveBeenCalled()
  })

  it('closes the database when closing the terminals never finishes', async () => {
    const p = parts({ service: { dispose: vi.fn(never) } })

    expect(await ends(shutdownApp(p.quit))).toBe(true)

    expect(p.knowledge.close).toHaveBeenCalled()
  })

  it('a background step that never finishes or throws leaves the later ones to run', async () => {
    const ran: string[] = []

    expect(await ends(stopInOrder({
      proactive: fails,
      residents: never,
      slack: () => { ran.push('slack') },
    }))).toBe(true)

    expect(ran).toEqual(['slack'])
  })
})
