import { randomUUID } from 'node:crypto'
import type { CheckBack, Signal } from '@shared/domain/proactive'
import type { ProactiveSettings } from '@shared/settings/proactiveSettings'
import type { GlabQueue } from '../proactive/glabQueue'
import type { ProactiveService } from '../proactive/proactiveService'
import { latchSignals, type SeenSignals } from '../proactive/signalLatch'
import { parseMraSignals } from '../proactive/watchers/residents'
import type { ResidentService } from '../residents/residentService'
import { makeUndo } from './proactiveUndo'

/** A check-back signal carries what it was about, which the clock leaves out. */
export function withCheckBackAbout(ingest: (signal: Signal) => void, checkBacks: () => readonly CheckBack[]): (signal: Signal) => void {
  return (signal) => {
    if (signal.kind !== 'checkBackDue') { ingest(signal); return }
    const about = checkBacks().find((c) => 'id' in signal.subject && c.id === signal.subject.id)?.about ?? ''
    ingest({ ...signal, facts: { ...signal.facts, about } })
  }
}

export interface ServiceWiring {
  service: ProactiveService
  settings: () => ProactiveSettings
  saveSettings: (next: ProactiveSettings) => void
  queue: Pick<GlabQueue, 'job' | 'ciJob'>
  residents: Pick<ResidentService, 'onKindSignals'>
  sink: (signal: Signal) => void
  enabled: () => boolean
  now: () => number
  /** The latch's memory, kept on disk so a restart does not send every standing signal again. */
  seen: { read(): SeenSignals; write(next: SeenSignals): void }
}

/** What happens when the person undoes an action or runs a routine, and what the MR desk's signals feed (the engine answers offers itself). Returns how to unhook. */
export function wireService(w: ServiceWiring): () => void {
  const { service } = w
  service.onUndo(makeUndo({
    offer: (id) => service.offers.get(id), settings: w.settings, saveSettings: w.saveSettings,
    job: (project, jobId) => w.queue.job(project, jobId), cancelJob: (project, jobId) => w.queue.ciJob('cancel', project, jobId),
  }))
  const offRoutine = service.onRunRoutine((id) => {
    w.sink({ id: randomUUID(), kind: 'routineDue', at: w.now(), subject: { type: 'routine', id }, baseImportance: 'important', facts: { manual: true } })
  })
  const offSignals = w.residents.onKindSignals((_id, stdout) => {
    if (!w.enabled()) return
    const { fresh, next } = latchSignals(w.seen.read(), parseMraSignals(stdout, w.now()))
    w.seen.write(next)
    for (const s of fresh) w.sink(s)
  })
  return () => { offRoutine(); offSignals() }
}
