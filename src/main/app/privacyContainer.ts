import { IPC } from '@shared/api'
import { cleanPrivacyConsents, PRIVACY_DISCLOSURES, type UsageConsentAnswer } from '@shared/domain/privacy'
import type { ChatService } from '../chat/chatService'
import { fireAndForget } from '../log/fireAndForget'
import { createHelperAccess, createReadAccess, type ReadAccess } from '../providers/helperAccess'
import type { ProviderRegistry } from '../providers/registry'
import type { PtyManager } from '../pty/ptyManager'
import type { SettingsService } from '../settings/settingsService'
import type { SessionStore } from '../store/sessionStore'
import { createPrivacyGate, type PrivacyGate, type PrivacySettings } from '../privacy/privacyGate'
import type { PrivacyService } from '../privacy/types'
import { ConsentStore, type ConsentState, type ConsentStorage } from '../statusBar/claudeUsage/consent'
import { broadcast } from '../windows/broadcast'
import type { RetentionSweeper } from '../privacy/retentionSweeper'

export type { ConsentStorage, PrivacyGate }

export interface PrivacyParts {
  gate: PrivacyGate
  service: PrivacyService
  /** Writes `gdprStrictMode`; consents are kept, so turning it back on restores the same set. */
  setStrict: (strict: boolean) => void
  /** Hands over the purge, export and sweeper once the stores they reach exist (`withPrivacyTargets`). */
  attach: (workers: PrivacyWorkers) => void
  /** Starts the retention sweeper; returns its stop. A no-op before `attach`. */
  startSweeper: () => () => void
}

export interface PrivacyWorkers {
  purge: PrivacyService['purge']
  export: PrivacyService['export']
  sweeper: RetentionSweeper
}

const USAGE_ANSWER: Record<ConsentState, UsageConsentAnswer> = { granted: 'allowed', declined: 'denied', unknown: 'unasked' }

/**
 * The privacy gate every background feature asks, and the service the privacy IPC delegates to.
 * The usage meter's consent stays `ConsentStore`'s (ADR-0019): the status only reports it.
 */
export function createPrivacy(deps: {
  settings: PrivacySettings
  /** Where the usage plugin keeps its consent answer; the same storage the plugin is given. */
  usageConsent: ConsentStorage
  now?: () => number
}): PrivacyParts {
  const gate = createPrivacyGate(deps.settings, deps.now)
  const usage = new ConsentStore(deps.usageConsent)
  let workers: PrivacyWorkers | null = null
  const ready = (): PrivacyWorkers => {
    if (workers === null) throw new Error('Privacy tools are not ready yet.')
    return workers
  }
  const service: PrivacyService = {
    status: async () => {
      const s = deps.settings.get()
      return {
        strict: s.gdprStrictMode,
        consents: cleanPrivacyConsents(s.privacyConsents),
        disclosures: PRIVACY_DISCLOSURES,
        retentionDays: s.dataRetentionDays,
        usageConsent: USAGE_ANSWER[usage.state()],
        held: gate.held(),
      }
    },
    purge: async (req) => ready().purge(req),
    export: async () => ready().export(),
  }
  return {
    gate, service,
    setStrict: (strict) => { deps.settings.patch({ gdprStrictMode: strict }) },
    attach: (w) => { workers = w },
    startSweeper: () => {
      const sweeper = workers?.sweeper
      sweeper?.start()
      return () => { sweeper?.stop() }
    },
  }
}

/** What Regent's helpers may read: by a session's provider, its consent and whether it is switched on. */
export interface HelperReading {
  access: ReadAccess
  reading: {
    may: (sessionId: string) => boolean
    /** Called after any settings change, which is what a consent or a provider switch is. */
    onChange(listener: () => void): () => void
  }
}

export function createHelperReading(o: {
  providers: Pick<ProviderRegistry, 'isEnabled'>
  gate: PrivacyGate
  service: { chat: Pick<ChatService, 'state'>; pty: Pick<PtyManager, 'providerOf'> }
  store: Pick<SessionStore, 'providers'>
  settings: Pick<SettingsService, 'onChange'>
  /** Filled here with the answer, for what was built before the services this reads. */
  slot: { may: (sessionId: string) => boolean }
  /** Drops what was kept of sessions that may no longer be read; run when a consent changes. */
  forget: () => void
}): HelperReading {
  const access = createReadAccess({
    helpersMayRead: createHelperAccess({ isEnabled: (p) => o.providers.isEnabled(p), gate: o.gate }),
    live: (id) => o.service.chat.state(id)?.provider ?? o.service.pty.providerOf(id),
    stored: {
      providerOf: (id) => o.store.providers.providerOf(id),
      isUnknownProvider: (id) => o.store.providers.isUnknownProvider(id),
    },
  })
  o.slot.may = (id) => access.may(id)
  o.gate.onChange(o.forget)
  return {
    access,
    reading: { may: (id) => access.may(id), onChange: (listener) => o.settings.onChange(() => { listener() }) },
  }
}

/** The app's privacy: over `settings.json`, telling every window when strict mode or a consent changes. */
export function createAppPrivacy(settings: PrivacySettings): { privacy: PrivacyParts; usageConsent: ConsentStorage } {
  const usageConsent: ConsentStorage = {
    load: () => settings.get().claudeUsageConsent,
    save: (state) => { settings.patch({ claudeUsageConsent: state }) },
  }
  const privacy = createPrivacy({ settings, usageConsent })
  privacy.gate.onChange(() => { fireAndForget(privacy.service.status().then((status) => { broadcast(IPC.privacyChanged, status) }), 'privacy') })
  return { privacy, usageConsent }
}
