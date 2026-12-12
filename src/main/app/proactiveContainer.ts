import { IPC } from '@shared/api'
import type { SettingsService } from '../settings/settingsService'
import { ProactiveService } from '../proactive/proactiveService'
import { ProactiveStore } from '../proactive/proactiveStore'
import { broadcast } from '../windows/broadcast'
import type { ContainerPaths } from './containerPaths'

export interface ProactiveParts {
  service: ProactiveService
  store: ProactiveStore
  /** Writes what is pending; called at quit. */
  dispose(): void
}

/**
 * Proactive Regent's offers, goals and activity: the two private files and the service over them.
 * Nothing runs until a later part starts it. Built by `createContainer`.
 */
export function createProactive(o: {
  paths: Pick<ContainerPaths, 'proactiveFile' | 'proactiveActionsFile'>
  settings: SettingsService
}): ProactiveParts {
  const store = new ProactiveStore({ main: o.paths.proactiveFile, actions: o.paths.proactiveActionsFile })
  const service = new ProactiveService({
    store,
    settings: () => o.settings.get().proactive,
    saveSettings: (next) => { o.settings.patch({ proactive: next }) },
    now: Date.now,
    sealToken: null,
    emit: (state) => { broadcast(IPC.proactiveChanged, state) },
  })
  return { service, store, dispose: () => { store.flush() } }
}
