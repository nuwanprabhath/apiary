/** Moving a conversation to another provider: the draft, the old provider's note, and the linked new session. */
import type { ChatState } from '@shared/domain/chat'
import type { ProviderId, SessionId } from '@shared/domain/ids'
import {
  canStart, type HandoverDraft, type HandoverFailure, type HandoverNote, type ProviderReadiness, type ProviderSwitch, type SessionStart, type SwitchResult,
} from '@shared/domain/provider'
import { notReadyText, PROVIDERS, switchedTitle } from '@shared/providers'
import { errorMessage } from '@shared/errors'
import { sessionTitle } from '@shared/sessionTitle'
import type { NewSessionInfo } from '@shared/types'
import { log } from '../log/logger'
import type { ProviderRegistry } from '../providers/registry'
import { requireAgent } from '../providers/capabilityRefusals'
import { HandoverError, type HandoverWriter, type ProviderAdapter } from '../providers/types'
import { draftHandover } from './handover'
import { noteDelivery } from './noteDelivery'

export { NOTE_WAIT_MS } from './noteDelivery'

/** How long a draft waits for the conversation's text to be loaded; then it is made from what there is. */
const TEXT_WAIT_MS = 20_000

export interface SwitchSession {
  cwd: string | null
  filePath: string
  title: string | null
  firstPrompt: string | null
}

export interface ProviderSwitchDeps {
  registry: Pick<ProviderRegistry, 'get' | 'ofSession' | 'isEnabled' | 'requireEnabled' | 'state'>
  store: {
    getSession: (id: SessionId) => SwitchSession | null
    getProject: (path: string) => { branch: string | null } | null
    setCustomTitle: (id: SessionId, title: string) => void
    providers: { setLink: (sessionId: SessionId, from: SessionId) => void }
  }
  /** Loads text only the session's provider has, for `ms` at most; says when what was said in a terminal could not be read. Never rejects. */
  loadText: (sessionId: SessionId, ms: number) => Promise<{ terminalMissing: boolean }>
  /** Starts a session in a folder main derived itself. */
  start: (cwd: string, start: SessionStart) => Promise<NewSessionInfo>
  /** Ends whatever runs the session. */
  stop: (sessionId: SessionId) => Promise<void>
  /** A turn is under way, or a question waits, in its chat or its terminal. */
  busy: (sessionId: SessionId) => Promise<boolean>
  /** The session's account is known to be at its usage limit. */
  atLimit: (sessionId: SessionId) => boolean
  send: (sessionId: SessionId, text: string) => void
  onState: (listener: (state: ChatState) => void) => () => void
  /** A link between two sessions was written. */
  linked?: () => void
}

export class ProviderSwitchService {
  /** The note being written per session; a new request or a cancel aborts it. */
  private readonly writing = new Map<SessionId, AbortController>()
  private readonly switching = new Set<SessionId>()
  /** Titles for new chats that have no row yet: Claude's gets one only when it has started and taken its first message. */
  private readonly titles = new Map<SessionId, string>()

  constructor(private readonly deps: ProviderSwitchDeps) {}

  async handover(sessionId: SessionId): Promise<HandoverDraft> {
    this.session(sessionId)
    const { text, carried } = await this.draft(sessionId, null)
    const from = this.agentOf(sessionId).id
    const writer = this.writerFor(sessionId)
    return { from: sessionId, text, carried, writer: writer.writer === null ? null : from, noWriterReason: writer.reason }
  }

  private async draft(sessionId: SessionId, written: string | null): Promise<Pick<HandoverDraft, 'text' | 'carried'>> {
    const { terminalMissing } = await this.deps.loadText(sessionId, TEXT_WAIT_MS)
    const session = this.session(sessionId)
    return draftHandover({
      file: session.filePath, from: PROVIDERS[this.agentOf(sessionId).id].text.label, title: session.title, folder: session.cwd,
      branch: this.deps.store.getProject(session.cwd)?.branch ?? null, firstPrompt: session.firstPrompt,
      terminalMissing,
    }, written)
  }

  private session(sessionId: SessionId): SwitchSession & { cwd: string } {
    const found = this.deps.store.getSession(sessionId)
    if (found === null || found.cwd === null) throw new Error(`Unknown session: ${sessionId}`)
    return { ...found, cwd: found.cwd }
  }

  private agentOf(sessionId: SessionId): ProviderAdapter { return requireAgent(this.deps.registry.ofSession(sessionId)) }

  private writerFor(sessionId: SessionId): { writer: HandoverWriter; reason: null } | { writer: null; reason: HandoverFailure } {
    const { registry, atLimit } = this.deps
    const adapter = this.agentOf(sessionId)
    const none = (reason: HandoverFailure): { writer: null; reason: HandoverFailure } => ({ writer: null, reason })
    if (adapter.handover === null) return none('unsupported')
    if (!registry.isEnabled(adapter.id)) return none('off')
    if (this.readiness(adapter.id) === 'signed-out') return none('signed-out')
    if (atLimit(sessionId)) return none('limit')
    return { writer: adapter.handover, reason: null }
  }

  private readiness(provider: ProviderId): ProviderReadiness {
    return this.deps.registry.state().providers.find((p) => p.id === provider)?.readiness ?? 'not-available'
  }

  /** Never rejects: a failure is an answer, and the popup keeps the draft. */
  async note(sessionId: SessionId): Promise<HandoverNote> {
    this.abort(sessionId)
    const controller = new AbortController()
    this.writing.set(sessionId, controller)
    try {
      this.session(sessionId)
      const { writer, reason } = this.writerFor(sessionId)
      if (writer === null) return { ok: false, reason }
      const written = await writer.write(sessionId, controller.signal)
      if (controller.signal.aborted) return { ok: false, reason: 'cancelled' }
      const { text } = await this.draft(sessionId, written)
      return { ok: true, text }
    } catch (e) {
      if (e instanceof HandoverError) return { ok: false, reason: e.reason }
      log.warn('chat', 'no handover note', { sessionId, error: errorMessage(e) })
      return { ok: false, reason: 'failed' }
    } finally {
      if (this.writing.get(sessionId) === controller) this.writing.delete(sessionId)
    }
  }

  private abort(sessionId: SessionId): void {
    this.writing.get(sessionId)?.abort()
    this.writing.delete(sessionId)
  }

  cancel(sessionId: SessionId): Promise<void> {
    this.abort(sessionId)
    return Promise.resolve()
  }

  /** Starts the linked session; the old one is left as it is, apart from a turn the person chose to stop. */
  async switchProvider(sessionId: SessionId, to: ProviderSwitch): Promise<SwitchResult> {
    if (this.switching.has(sessionId)) throw new Error('This chat is already being switched')
    this.switching.add(sessionId)
    try {
      this.abort(sessionId)
      return await this.switchNow(sessionId, to)
    } finally {
      this.switching.delete(sessionId)
    }
  }

  private async switchNow(sessionId: SessionId, to: ProviderSwitch): Promise<SwitchResult> {
    const { deps } = this
    const old = this.session(sessionId)
    const from = this.check(sessionId, to)
    if (!to.stopOld && await deps.busy(sessionId)) throw new Error(`${PROVIDERS[from].text.label} is still working`)
    const session = await deps.start(old.cwd, { provider: to.provider, surface: 'chat' })
    const next = session.sessionId
    if (next === null) throw new Error('The new chat has no session')
    const note = to.handover === null || to.handover.trim() === '' ? null : to.handover
    let failed: string | null = null
    if (to.stopOld) {
      // The new chat exists by now: an old turn that will not stop must not leave it unlinked.
      await deps.stop(sessionId).catch((e: unknown) => { failed = `The old chat did not stop: ${errorMessage(e)}` })
    }
    deps.store.providers.setLink(next, sessionId)
    this.titles.set(next, switchedTitle(from, to.provider, sessionTitle(old)))
    this.applyTitles()
    deps.linked?.()
    log.info('chat', 'switched provider', { from: sessionId, to: next, provider: to.provider, note: note !== null })
    if (note === null) return { session, unsentNote: null, error: failed }
    const error = failed ?? await noteDelivery(deps, next, note)
    return { session, unsentNote: error === null ? null : note, error }
  }

  /** Names the new chats that have a row by now; asked after each scan. */
  applyTitles(): void {
    for (const [id, title] of [...this.titles]) {
      if (this.deps.store.getSession(id) === null) continue
      this.deps.store.setCustomTitle(id, title)
      this.titles.delete(id)
    }
  }

  /** Refuses a receiver the person did not agree to, or that cannot take the conversation; answers the old provider. */
  private check(sessionId: SessionId, to: ProviderSwitch): ProviderId {
    const { registry } = this.deps
    if (to.agreedRecipient !== to.provider) throw new Error('The receiver of the note was not confirmed')
    const from = this.agentOf(sessionId).id
    if (from === to.provider) throw new Error(`This chat is already with ${PROVIDERS[from].text.label}`)
    registry.requireEnabled(to.provider)
    const readiness = this.readiness(to.provider)
    if (!canStart(readiness)) throw new Error(notReadyText(to.provider, readiness))
    if (registry.get(to.provider).chat === null) throw new Error(`${PROVIDERS[to.provider].text.label} has no chat`)
    return from
  }
}
