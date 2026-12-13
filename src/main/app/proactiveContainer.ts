import { join } from 'node:path'
import { IPC } from '@shared/api'
import type { SessionId } from '@shared/domain/ids'
import type { ChatService } from '../chat/chatService'
import type { LibraryStateService } from '../library/libraryStateService'
import type { SettingsService } from '../settings/settingsService'
import { safeStorageCipher } from '../remote/safeStorageCipher'
import { AgentToken } from '../proactive/agentToken'
import { Investigations } from '../proactive/investigations'
import { ProactiveService } from '../proactive/proactiveService'
import { ProactiveStore } from '../proactive/proactiveStore'
import { turnGuardSettings } from '../residents/claudeSettings'
import { writeInvestigationGuard } from '../proactive/investigationGuard'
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
  paths: Pick<ContainerPaths, 'proactiveFile' | 'proactiveActionsFile' | 'investigationGuardDir'>
  settings: SettingsService
  resourcesDir: string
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
  const hook = join(o.resourcesDir, 'residents', 'regent', 'turn-guard.mjs')
  const investigations = new Investigations(store, agentToken, {
    guardSettingsFile: () => writeInvestigationGuard(o.paths.investigationGuardDir, hook, turnGuardSettings),
  })
  return { service, store, agentToken, investigations, dispose: () => { store.flush() } }
}

/**
 * Frees an investigation's slot when its chat exits, forgets the marks and nudge times of sessions
 * that are gone, and hands back what the driver calls when Regent sends into a session.
 */
export function wireInvestigations(o: {
  investigations: Investigations
  chat: Pick<ChatService, 'onState'>
  sessionExists: (sessionId: string) => boolean
  library: Pick<LibraryStateService, 'snapshot' | 'set'>
}): { nudged: (sessionId: SessionId) => void } {
  o.chat.onState((state) => { if (state.status === 'exited') o.investigations.sessionEnded(state.sessionId) })
  o.investigations.prune(o.sessionExists)
  const nudged = (sessionId: SessionId): void => {
    const kept = Object.entries(o.library.snapshot().state.regentNudged).filter(([id]) => o.sessionExists(id))
    o.library.set({ regentNudged: { ...Object.fromEntries(kept), [sessionId]: Date.now() } })
  }
  return { nudged }
}
