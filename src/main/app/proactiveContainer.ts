import { IPC } from '@shared/api'
import type { SettingsService } from '../settings/settingsService'
import { safeStorageCipher } from '../remote/safeStorageCipher'
import { AgentToken } from '../proactive/agentToken'
import { Investigations } from '../proactive/investigations'
import { ProactiveService } from '../proactive/proactiveService'
import { ProactiveStore } from '../proactive/proactiveStore'
import { broadcast } from '../windows/broadcast'
import type { ContainerPaths } from './containerPaths'

export interface ProactiveParts {
  service: ProactiveService
  store: ProactiveStore
  /** The read-only GitLab token Regent's and investigation shells get as `GITLAB_TOKEN` (`env()`). */
  agentToken: AgentToken
  /** The sessions started to investigate an offer, launched read-only (`launchPolicy`). */
  investigations: Investigations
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
  const agentToken = new AgentToken(store, safeStorageCipher())
  const service = new ProactiveService({
    store,
    agentToken,
    settings: () => o.settings.get().proactive,
    saveSettings: (next) => { o.settings.patch({ proactive: next }) },
    now: Date.now,
    emit: (state) => { broadcast(IPC.proactiveChanged, state) },
  })
  const investigations = new Investigations(store, agentToken)
  return { service, store, agentToken, investigations, dispose: () => { store.flush() } }
}
