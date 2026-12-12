import type { ActionEvent } from '@shared/domain/proactive'
import type { ProactiveStore } from './proactiveStore'

import { LEARN_DAY_MS } from './learning'

/** What the person did themselves, as kinds and subjects only; never message text. */
export class ActionLog {
  private seq = 0

  constructor(private readonly store: ProactiveStore, private readonly now: () => number, private readonly allowed: () => boolean) {}

  add(e: Omit<ActionEvent, 'id' | 'at'>): void {
    if (!this.allowed()) return
    const at = this.now()
    this.seq += 1
    const event: ActionEvent = { ...e, id: `act-${String(at)}-${String(this.seq)}`, at }
    this.store.updateActions((a) => ({ ...a, events: [...a.events, event] }))
  }

  label(id: string, label: string): void {
    this.store.updateActions((a) => ({ ...a, events: a.events.map((e) => (e.id === id ? { ...e, label } : e)) }))
  }

  recent(days: number): ActionEvent[] {
    const since = this.now() - days * LEARN_DAY_MS
    return this.store.readActions().events.filter((e) => e.at >= since)
  }
}
