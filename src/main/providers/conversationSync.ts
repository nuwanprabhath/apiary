/**
 * Joins a provider's own conversations to Apiary's journals and rows. A conversation is sent to from
 * one surface at a time: the program does not lock it, and two that send lose a turn. A load only
 * reads, which a terminal on the conversation does not notice. Claude's files are read directly, so
 * every method does nothing for it.
 */
import type { ProviderId, PtyId, SessionId } from '@shared/domain/ids'
import { PROVIDERS } from '@shared/providers'
import { errorMessage } from '@shared/errors'
import { within } from '@shared/within'
import { log } from '../log/logger'
import type { EngineState, SessionJournal } from './journal/types'
import type { ProviderRegistry } from './registry'
import type { ListedConversation, ProviderAdapter } from './types'

export interface SyncRow {
  cwd: string | null
  lastActiveAtMs: number
}

export interface ConversationSyncDeps {
  registry: Pick<ProviderRegistry, 'all' | 'capabilities' | 'isEnabled' | 'ofSession'>
  journalOf: (provider: ProviderId) => SessionJournal | null
  rows: {
    get: (id: SessionId) => SyncRow | null
    /** Every stored session of a provider. */
    of: (provider: ProviderId) => { sessionId: SessionId; cwd: string | null }[]
  }
  engine: {
    of: (id: SessionId) => EngineState | null
    update: (id: SessionId, patch: Partial<EngineState>) => void
  }
  surfaces: {
    /** A chat holds it, or one is being opened. */
    chat: (id: SessionId) => boolean
    /** An Apiary chat was opened on it at some time in this run. */
    madeByChat: (id: SessionId) => boolean
    /** A terminal keyed by it runs, or one is being started. */
    terminal: (id: SessionId) => boolean
    /** A chat or a terminal is being opened on it, and has not started: it may still turn out to be another terminal's. */
    opening: (id: SessionId) => boolean
    alive: (ptyId: PtyId) => boolean
  }
  /** New journals were written: scan them into the database. */
  added: () => Promise<unknown>
  now: () => number
  /** A folder with its links followed, or as it is written when it is gone. */
  realFolder: (cwd: string) => string
}

/**
 * How long a new terminal has been working when its conversation is looked for before its turn is over.
 * agy lists one about two seconds after its first message (measured); each look starts its program once.
 */
const LOOKS_WHILE_WORKING_MS = [5_000, 15_000, 45_000]

/** A new terminal whose conversation is not known yet; its program does not say which it is on. */
interface NewTerminal {
  provider: ProviderId
  cwd: string
  /** `cwd` with its links followed, as `agy` may name it. */
  folder: string
  startedAtMs: number
  /** The folder's sessions Apiary knew when it started: none of them is this terminal's. */
  known: ReadonlySet<SessionId>
  /** The turn it is in, as far as Apiary has seen: since when, and how often it was looked for. Null between turns. */
  working: { sinceMs: number; looks: number } | null
}

type Listing = ProviderAdapter & { conversations: NonNullable<ProviderAdapter['conversations']> }

const listsConversations = (a: ProviderAdapter): a is Listing => a.conversations !== null

export class ConversationSync {
  private readonly unmatched = new Map<PtyId, NewTerminal>()
  private readonly matched = new Map<PtyId, SessionId>()
  /** Sessions Apiary named before their terminal started: known from then on, so no other new terminal is on one. */
  private readonly named = new Set<SessionId>()
  /** Sessions a terminal of Apiary's has had in this run. */
  private readonly ranIn = new Set<SessionId>()
  /** The load running per session; `stopped` says its result must not be written. */
  private readonly loads = new Map<SessionId, { done: Promise<void>; stopped: boolean }>()
  /** Conversations read while a terminal had them; a later look shows that text at once and reads the rest behind it. */
  private readonly readInTerminal = new Set<SessionId>()
  private discovering: Promise<boolean> | null = null

  constructor(private readonly deps: ConversationSyncDeps) {}

  /** Adds a journal, without text, for each conversation of a switched-on provider that is new here; whether there were any. */
  discover(): Promise<boolean> {
    this.discovering ??= this.discoverNow().finally(() => { this.discovering = null })
    return this.discovering
  }

  /** `discover`, waited for no longer than `ms`; what it finds later still arrives. A failure is only logged. */
  async discoverWithin(ms: number): Promise<void> {
    const logged = this.discover().catch((e: unknown) => { log.warn('auto-import', 'could not add conversations', { error: errorMessage(e) }) })
    await within(logged, ms)
  }

  private async discoverNow(): Promise<boolean> {
    const created: { provider: ProviderId; sessionId: SessionId }[] = []
    for (const adapter of this.deps.registry.all()) {
      if (!listsConversations(adapter) || !this.deps.registry.isEnabled(adapter.id)) continue
      if (!this.deps.registry.capabilities(adapter.id).sessions.import) continue
      for (const conversation of await this.list(adapter) ?? []) {
        if (this.deps.rows.get(conversation.sessionId) !== null) continue
        try {
          await this.createJournal(adapter.id, conversation)
          created.push({ provider: adapter.id, sessionId: conversation.sessionId })
        } catch (e) {
          log.warn('auto-import', 'could not add a conversation', { provider: adapter.id, sessionId: conversation.sessionId, error: errorMessage(e) })
        }
      }
    }
    if (created.length === 0) return false
    await this.deps.added()
    for (const added of created) {
      if (this.deps.rows.get(added.sessionId) === null) log.warn('auto-import', 'could not add a conversation', { ...added, error: 'a scan did not list it' })
    }
    return true
  }

  /** Null when it could not be read. */
  private async list(adapter: Listing): Promise<ListedConversation[] | null> {
    try {
      return await adapter.conversations.list()
    } catch (e) {
      log.warn('auto-import', 'could not list conversations', { provider: adapter.id, error: errorMessage(e) })
      return null
    }
  }

  private async createJournal(provider: ProviderId, c: ListedConversation): Promise<void> {
    const journal = this.deps.journalOf(provider)
    if (journal === null) return
    await journal.create({ sessionId: c.sessionId, cwd: c.cwd, title: c.title, startedAtMs: c.updatedAtMs })
    this.deps.engine.update(c.sessionId, { needsLoad: true })
  }

  /** The adapter of a session this class looks after; null for Claude's, and for an agent this build does not know. */
  private adapterOf(id: SessionId): Listing | null {
    const adapter = this.deps.registry.ofSession(id)
    return adapter !== null && listsConversations(adapter) ? adapter : null
  }

  /** Loads the conversation's text into its journal, if it lacks some and no chat holds it. */
  async ensureText(id: SessionId): Promise<void> {
    const adapter = this.adapterOf(id)
    if (adapter === null || !this.deps.registry.isEnabled(adapter.id)) return
    const running = this.loads.get(id)
    if (running !== undefined) return running.done
    const load = { done: Promise.resolve(), stopped: false }
    this.loads.set(id, load)
    load.done = this.load(adapter, id, load).finally(() => { this.loads.delete(id) })
    return load.done
  }

  /** `ensureText` for a read of the transcript: a failed load leaves what the journal has. */
  async loadIfPossible(id: SessionId): Promise<void> {
    await this.ensureText(id).catch((e: unknown) => { log.warn('auto-import', 'could not load a conversation', { sessionId: id, error: errorMessage(e) }) })
  }

  /** For a person looking at the session: waits for its text, unless there is some and a terminal adds to it. */
  async loadForView(id: SessionId): Promise<void> {
    const load = this.loadIfPossible(id)
    if (!this.readInTerminal.has(id) || !this.usedInTerminal(id)) await load
  }

  /** `loadIfPossible`, waited for no longer than `ms`; whether what was said in a terminal could not be read. */
  async loadWithin(id: SessionId, ms: number): Promise<{ terminalMissing: boolean }> {
    this.readInTerminal.delete(id)
    await within(this.loadIfPossible(id), ms)
    return { terminalMissing: this.deps.engine.of(id)?.needsLoad !== false && this.usedInTerminal(id) && !this.readInTerminal.has(id) }
  }

  private usedInTerminal(id: SessionId): boolean {
    const cwd = this.adapterOf(id) === null ? null : this.deps.rows.get(id)?.cwd ?? null
    return cwd !== null && this.inTerminal(id, cwd)
  }

  /** Called for as long as a terminal works: finds the conversation of a new one without waiting for a long first turn. */
  async terminalWorking(ptyId: PtyId): Promise<void> {
    const terminal = this.unmatched.get(ptyId)
    if (terminal === undefined) return
    const working = terminal.working ??= { sinceMs: this.deps.now(), looks: 0 }
    const due = LOOKS_WHILE_WORKING_MS[working.looks]
    if (due === undefined || this.deps.now() - working.sinceMs < due) return
    working.looks += 1
    await this.settle(ptyId, 'working')
  }

  /** A turn in a terminal is over, or the terminal is: finds the conversation of a new one, and reads what was said when it is on screen. */
  async terminalTurnOver(ptyId: PtyId, key: SessionId, shown: boolean): Promise<void> {
    const terminal = this.unmatched.get(ptyId)
    if (terminal !== undefined) terminal.working = null
    await this.settle(ptyId)
    if (shown) await this.loadIfPossible(this.matched.get(ptyId) ?? key)
  }

  /** An explicit import loads the text of what was picked, one program at a time. */
  async importText(ids: readonly SessionId[]): Promise<void> {
    for (const id of ids) await this.loadIfPossible(id)
  }

  private async load(adapter: Listing, id: SessionId, load: { stopped: boolean }): Promise<void> {
    const row = this.deps.rows.get(id)
    const journal = this.deps.journalOf(adapter.id)
    if (row === null || row.cwd === null || journal === null) return
    if (this.deps.engine.of(id)?.needsLoad === false || this.deps.surfaces.chat(id)) return
    const messages = await adapter.conversations.load(id, row.cwd)
    if (load.stopped || this.deps.surfaces.chat(id)) return
    const outcome = await journal.reconcile(id, messages, row.lastActiveAtMs)
    if (outcome === 'kept') log.warn('auto-import', 'a conversation lacks messages Apiary has, so they were kept', { sessionId: id, provider: adapter.id })
    // More may be said in its terminal, which nothing tells Apiary of.
    const more = this.inTerminal(id, row.cwd)
    if (more) this.readInTerminal.add(id)
    this.deps.engine.update(id, { needsLoad: more })
  }

  private isIn(cwd: string | null | undefined, t: Pick<NewTerminal, 'cwd' | 'folder'>): boolean {
    return cwd !== null && cwd !== undefined && (cwd === t.cwd || this.deps.realFolder(cwd) === t.folder)
  }

  /** It was begun here, so it cannot be the conversation of a new terminal that does not say which it is on. */
  private begunHere(id: SessionId): boolean {
    return this.named.has(id) || this.deps.surfaces.madeByChat(id)
  }

  /** Its terminal, or a new terminal of the folder that may turn out to be on it. */
  private inTerminal(id: SessionId, cwd: string): boolean {
    const { surfaces } = this.deps
    if (surfaces.terminal(id)) return true
    for (const [ptyId, matched] of this.matched) if (matched === id && surfaces.alive(ptyId)) return true
    for (const [ptyId, t] of this.unmatched) {
      if (surfaces.alive(ptyId) && !t.known.has(id) && !this.begunHere(id) && this.isIn(cwd, t)) return true
    }
    return false
  }

  /** Before a new terminal's process starts: notes what it cannot be on. */
  terminalStarting(ptyId: PtyId, cwd: string, provider: ProviderId): void {
    if (!this.deps.registry.all().filter(listsConversations).some((a) => a.id === provider)) return
    const place = { cwd, folder: this.deps.realFolder(cwd) }
    const known = this.deps.rows.of(provider).filter((s) => this.isIn(s.cwd, place)).map((s) => s.sessionId)
    this.unmatched.set(ptyId, { provider, ...place, startedAtMs: this.deps.now(), known: new Set(known), working: null })
  }

  /** Before the process of a terminal on a session Apiary named (`ProviderLaunch.newSession`): lists it, with nothing said yet. */
  async terminalNamed(sessionId: SessionId, cwd: string, provider: ProviderId): Promise<void> {
    this.named.add(sessionId)
    this.ranIn.add(sessionId)
    await this.createJournal(provider, { sessionId, cwd, title: null, updatedAtMs: this.deps.now() })
    await this.deps.added()
  }

  /** The session a new terminal was matched to, once Apiary has it: a window told sooner could not open it. */
  terminalSession(ptyId: PtyId): SessionId | null {
    const id = this.matched.get(ptyId)
    return id === undefined || this.deps.rows.get(id) === null ? null : id
  }

  private isCandidate(t: NewTerminal, c: ListedConversation): boolean {
    const { surfaces } = this.deps
    const id = c.sessionId
    return !t.known.has(id) && c.updatedAtMs >= t.startedAtMs && this.isIn(c.cwd, t)
      && !this.begunHere(id) && ![...this.matched.values()].includes(id)
      && (surfaces.opening(id) || (!surfaces.chat(id) && !surfaces.terminal(id)))
  }

  /** Another new terminal it cannot be told from: what one of them has just begun would fit both. */
  private hasTwin(ptyId: PtyId, t: NewTerminal): boolean {
    return [...this.unmatched].some(([other, o]) => other !== ptyId && o.provider === t.provider && o.folder === t.folder && this.deps.surfaces.alive(other))
  }

  /**
   * Finds the conversation a new terminal is on: during its first turn, after it, and when it ends. Matched
   * only when exactly one fits, and during a turn only when it has its title (nothing asks for one later) and
   * no other new terminal may be the one that began it. Answers those that still may be its own, or null when that cannot be told.
   */
  async settle(ptyId: PtyId, turn: 'working' | 'over' = 'over'): Promise<ReadonlySet<SessionId> | null> {
    const terminal = this.unmatched.get(ptyId)
    if (terminal === undefined) return new Set()
    const ended = !this.deps.surfaces.alive(ptyId)
    const adapter = this.deps.registry.all().filter(listsConversations).find((a) => a.id === terminal.provider)
    const listed = adapter === undefined ? null : await this.list(adapter)
    // Another call settled it while the list was read.
    if (this.unmatched.get(ptyId) !== terminal) return new Set()
    const candidates = listed?.filter((c) => this.isCandidate(terminal, c)) ?? null
    const [only, ...others] = candidates ?? []
    const tooSoon = turn === 'working' && (only?.title === null || this.hasTwin(ptyId, terminal))
    if (only !== undefined && others.length === 0 && !tooSoon) {
      this.unmatched.delete(ptyId)
      this.matched.set(ptyId, only.sessionId)
      this.ranIn.add(only.sessionId)
      if (this.deps.rows.get(only.sessionId) === null) {
        await this.createJournal(terminal.provider, only)
        await this.deps.added()
      }
      return new Set()
    }
    if (ended) {
      this.unmatched.delete(ptyId)
      return new Set()
    }
    return candidates === null ? null : new Set(candidates.map((c) => c.sessionId))
  }

  /** Asked before a chat or a terminal opens an existing session: stops its load, and refuses one a new terminal may be on. */
  async requireFree(id: SessionId): Promise<void> {
    const adapter = this.adapterOf(id)
    if (adapter === null) return
    const load = this.loads.get(id)
    if (load !== undefined) {
      // A load cannot be aborted, so its answer is dropped and its program awaited.
      load.stopped = true
      await load.done.catch((e: unknown) => { log.warn('chat', 'a stopped load failed', { error: errorMessage(e) }) })
    }
    const on = await this.newTerminalOn(id)
    if (on !== null) throw new Error(`This conversation may be open in the ${PROVIDERS[on].text.label} terminal in this folder. Close that terminal first.`)
  }

  /** The provider of a new terminal that may turn out to be on the session; null when none may. */
  async newTerminalOn(id: SessionId): Promise<ProviderId | null> {
    if (this.adapterOf(id) === null) return null
    const cwd = this.deps.rows.get(id)?.cwd
    for (const [ptyId, t] of [...this.unmatched]) {
      if (!this.isIn(cwd, t)) continue
      const candidates = await this.settle(ptyId)
      if (candidates === null ? !t.known.has(id) : candidates.has(id)) return t.provider
    }
    return null
  }

  /** Whether text is on its way into the session's journal. */
  isLoading(id: SessionId): boolean {
    return this.loads.has(id)
  }

  /** Removes a journal's text, keeping its session, on or off; false when there is no journal to trim. */
  async trim(id: SessionId, provider: ProviderId | null = this.deps.registry.ofSession(id)?.id ?? null): Promise<boolean> {
    const journal = provider === null ? null : this.deps.journalOf(provider)
    if (journal === null) return false
    const load = this.loads.get(id)
    if (load !== undefined) {
      // A load that finishes after this would put the text back.
      load.stopped = true
      await load.done.catch((e: unknown) => { log.warn('auto-import', 'a stopped load failed', { error: errorMessage(e) }) })
    }
    this.readInTerminal.delete(id)
    await journal.trim(id)
    return true
  }

  /** A terminal starts on a known session: what is typed there does not reach the journal. */
  markUsedInTerminal(id: SessionId): void {
    if (this.adapterOf(id) === null) return
    this.ranIn.add(id)
    this.deps.engine.update(id, { needsLoad: true })
  }

  ranInTerminal(id: SessionId): boolean { return this.ranIn.has(id) }
}
