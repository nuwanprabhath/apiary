import { randomUUID } from 'node:crypto'
import type { Signal } from '@shared/domain/proactive'
import type { ProactiveSettings } from '@shared/settings/proactiveSettings'
import type { Engine } from '../proactive/engine'
import type { ActionLog } from '../proactive/actionLog'
import type { Executor } from '../proactive/executor'
import type { GlabQueue } from '../proactive/glabQueue'
import { suggest } from '../proactive/learning'
import type { ProactiveService } from '../proactive/proactiveService'
import type { ProactiveStore } from '../proactive/proactiveStore'
import { parseMraSignals } from '../proactive/watchers/residents'
import { fireAndForget } from '../log/fireAndForget'
import type { ResidentService } from '../residents/residentService'
import { makeUndo } from './proactiveUndo'

export interface ServiceWiring {
  service: ProactiveService
  store: ProactiveStore
  settings: () => ProactiveSettings
  saveSettings: (next: ProactiveSettings) => void
  engine: Pick<Engine, 'offerEdited'>
  executor: Pick<Executor, 'execute'>
  queue: Pick<GlabQueue, 'job' | 'ciJob'>
  actionLog: ActionLog
  residents: Pick<ResidentService, 'onKindSignals'>
  sink: (signal: Signal) => void
  learning: () => boolean
  shadow: () => boolean
  enabled: () => boolean
  now: () => number
}

/** What happens when the person answers an offer, undoes an action or runs a routine, and what the MR desk's signals feed. Returns how to unhook. */
export function wireService(w: ServiceWiring): () => void {
  const { service } = w
  service.onUndo(makeUndo({
    offer: (id) => service.offers.get(id), settings: w.settings, saveSettings: w.saveSettings,
    job: (project, jobId) => w.queue.job(project, jobId), cancelJob: (project, jobId) => w.queue.ciJob('cancel', project, jobId),
  }))
  const offRoutine = service.onRunRoutine((id) => {
    w.sink({ id: randomUUID(), kind: 'routineDue', at: w.now(), subject: { type: 'routine', id }, baseImportance: 'important', facts: { manual: true } })
  })
  const offAnswered = service.onAnswered((offer, t) => {
    w.actionLog.add({ kind: 'answeredOffer', subject: offer.subject })
    if (t.effect === 'execute') {
      if (w.shadow()) service.apply(offer.id, { kind: 'report', text: 'Shadow mode is on, so nothing was run.' })
      else fireAndForget(w.executor.execute(offer.id), 'proactive')
    } else if (t.effect === 'toRegent') {
      const edit = offer.answers.at(-1)?.answer
      if (edit?.kind === 'edit') fireAndForget(w.engine.offerEdited(offer, edit.text), 'proactive')
    }
    if (w.learning()) {
      service.setSuggestions(suggest({ evidence: w.store.read().evidence, offers: service.offers.all(), actions: w.actionLog.recent(30), rules: w.settings().rules, now: w.now() }))
    }
  })
  const offSignals = w.residents.onKindSignals((_id, stdout) => {
    if (w.enabled()) for (const s of parseMraSignals(stdout, w.now())) w.sink(s)
  })
  return () => { offRoutine(); offAnswered(); offSignals() }
}
