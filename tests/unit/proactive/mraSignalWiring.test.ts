import { describe, expect, it, vi } from 'vitest'
import type { Signal } from '@shared/domain/proactive'
import { wireService, type ServiceWiring } from '../../../src/main/app/proactiveWiring'

const out = JSON.stringify({ signals: [{ kind: 'conflict', iid: 7, project: 'g/p', branch: 'feat', facts: { author: 'ann', mine: false } }] })

describe('the MR desk signals wiring', () => {
  it('passes a standing signal once, and remembers it across a restart', () => {
    let remembered: Record<string, string> = {}
    const build = (): { sink: ReturnType<typeof vi.fn>; emit: () => void } => {
      let hear: (id: string, stdout: string) => void = () => {}
      const sink = vi.fn<(s: Signal) => void>()
      wireService({
        service: { onUndo: () => {}, onRunRoutine: () => () => {}, offers: { get: () => null } },
        residents: { onKindSignals: (fn: typeof hear) => { hear = fn; return () => {} } },
        sink, enabled: () => true, now: () => 1, settings: () => ({}), saveSettings: () => {}, queue: {},
        seen: { read: () => remembered, write: (n: Record<string, string>) => { remembered = n } },
      } as unknown as ServiceWiring)
      return { sink, emit: () => { hear('mr', out) } }
    }
    const first = build()
    first.emit(); first.emit()
    expect(first.sink).toHaveBeenCalledTimes(1)
    const restarted = build()
    restarted.emit()
    expect(restarted.sink).not.toHaveBeenCalled()
  })
})
