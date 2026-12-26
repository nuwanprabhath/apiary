import { STARTER_PET } from '@shared/pets/builtins'
import { cleanLine, validatePet } from '@shared/pets/validate'
import {
  LINES_JSON_SCHEMA, PET_JSON_SCHEMA, buildChatPrompt, buildCommentPrompt, buildDesignPrompt, buildVoicePrompt,
  extractStructured, CHAT_HISTORY, type ChatTurn, type VoiceContext,
} from '@shared/pets/prompt'
import { PET_MODELS, type PetArrival, type PetExportFile, type PetModel, type PetRecord, type PetsState } from '@shared/pets/state'
import { errorMessage } from '@shared/errors'
import { isRecord } from '@shared/guards'
import { extractText, type ClaudeOneShot } from '../claude/claudeOneShot'
import { log } from '../log/logger'
import { readTextFile, writeTextFile } from '../fs/textFile'
import type { PetStore } from './petStore'

/** What the pets need of a one-shot runner, so any provider's adapter can give one. */
type OneShot = Pick<ClaudeOneShot, 'busy' | 'cancel' | 'run'>

/** A pet's lines are written afresh at most this often. */
export const VOICE_INTERVAL_MS = 60 * 60 * 1000
/** At most one remark on Claude's work this often, across all pets — about 15 calls an hour, at most. */
export const COMMENT_INTERVAL_MS = 3 * 60 * 1000
const CHAT_REPLY_CHARS = 300

/** A pet file is small; anything much bigger is not one. */
const MAX_IMPORT_BYTES = 64 * 1024

export interface PetServiceDeps {
  store: PetStore
  /** A one-shot `claude` runner; called once per kind of call (design, voice, chat, comment) so a
   *  chat is never stuck behind a voice refresh. Built in the container, over the configured `claude`. */
  makeRunner: () => OneShot
  /** Something about the pets changed: broadcast `petsChanged`. */
  onChanged: () => void
  now?: () => number
  timeouts?: { design?: number; voice?: number; chat?: number }
}

function cleanReply(s: string): string {
  // eslint-disable-next-line no-control-regex -- control characters are what is being removed
  const flat = s.replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '').trim()
  return [...flat].slice(0, CHAT_REPLY_CHARS).join('')
}

/**
 * The pets' use of `claude`: designing a pet, writing its lines for the hour, and chatting.
 *
 * Each kind has its own runner, so a chat is never stuck behind a voice refresh or a design. Only
 * counts and session titles go into a voice prompt, never anything said in a session; and nothing
 * a pet or the user says is logged — only which kind of call, the model, how long, and whether it
 * worked. Every answer goes through `validatePet` or the line cleaner before it is kept.
 */
export class PetService {
  private readonly design: OneShot
  private readonly voiceRunner: OneShot
  private readonly chatRunner: OneShot
  private readonly commentRunner: OneShot
  private lastComment = -Infinity
  private readonly now: () => number
  private generating = false
  private arrival: PetArrival | null = null
  private arrivals = 0
  /** When a voice refresh was last tried per pet — a failure waits out the interval too. */
  private readonly voiceTried = new Map<string, number>()
  private readonly history = new Map<string, ChatTurn[]>()

  constructor(private readonly deps: PetServiceDeps) {
    this.design = deps.makeRunner()
    this.voiceRunner = deps.makeRunner()
    this.chatRunner = deps.makeRunner()
    this.commentRunner = deps.makeRunner()
    this.now = deps.now ?? Date.now
  }

  /**
   * Writes a pet to a file the user chose in a save dialog (the path never comes from the
   * renderer). Not atomic: it is an export for the user to keep, not state Apiary reads back.
   */
  exportToFile(id: string, path: string): void {
    const pet = this.deps.store.get(id)
    if (pet === undefined) throw new Error('No such pet.')
    const file: PetExportFile = { apiaryPet: 1, spec: pet.spec }
    writeTextFile(path, `${JSON.stringify(file, null, 2)}\n`)
  }

  /** Reads a pet file the user chose in an open dialog: size-capped, and through `validatePet`. */
  importFromFile(path: string): PetRecord {
    const text = readTextFile(path)
    if (text.length > MAX_IMPORT_BYTES) throw new Error('That file is too large to be a pet.')
    let raw: unknown
    try { raw = JSON.parse(text) } catch { throw new Error('That file is not a pet.') }
    const spec = isRecord(raw) && raw.apiaryPet === 1 ? validatePet(raw.spec) : null
    if (spec === null) throw new Error('That file is not a pet.')
    const pet = this.deps.store.add(spec)
    this.deps.onChanged()
    return pet
  }

  state(): PetsState {
    return { enabled: this.deps.store.enabled, pets: this.deps.store.list(), generating: this.generating, arrival: this.arrival }
  }

  /** A pet was dropped into another window (`PetPlacement.dropOutside`): that window places it. */
  arrive(arrival: Omit<PetArrival, 'seq'>): void {
    this.arrivals += 1
    this.arrival = { ...arrival, seq: this.arrivals }
    this.deps.onChanged()
  }

  /** The pet has a place again: a window that loads later must not drop it at the old point. */
  settled(id: string): void {
    if (this.arrival?.id === id) this.arrival = null
  }

  /**
   * Turning pets on for the first time hatches one: designed by Haiku from nothing, or the starter
   * pet when that cannot be done — pets on should never mean an empty bar.
   */
  async setEnabled(on: boolean): Promise<void> {
    this.deps.store.setEnabled(on)
    this.deps.onChanged()
    if (!on || this.deps.store.list().length > 0 || this.generating) return
    try {
      await this.generate(null, 'haiku')
    } catch {
      if (this.deps.store.list().length === 0) {
        this.deps.store.add(STARTER_PET)
        this.deps.onChanged()
      }
    }
  }

  async generate(description: string | null, model: PetModel = 'haiku'): Promise<PetRecord> {
    if (this.generating) throw new Error('Already hatching a pet.')
    const m: PetModel = (PET_MODELS as readonly string[]).includes(model) ? model : 'haiku'
    this.generating = true
    this.deps.onChanged()
    const started = this.now()
    try {
      const stdout = await this.design.run({
        prompt: buildDesignPrompt(description), model: m, jsonSchema: PET_JSON_SCHEMA,
        timeoutMs: this.deps.timeouts?.design ?? 120_000, what: 'a pet', tag: 'pet',
      })
      const spec = validatePet(extractStructured(stdout))
      if (spec === null) throw new Error("Claude's reply had no pet in it. Try describing it differently.")
      const pet = this.deps.store.add(spec, { model: m })
      log.info('pets', 'designed', { model: m, ms: this.now() - started, described: description !== null })
      return pet
    } catch (e) {
      log.warn('pets', 'design failed', { model: m, ms: this.now() - started, error: errorMessage(e) })
      throw e
    } finally {
      this.generating = false
      this.deps.onChanged()
    }
  }

  cancelGenerate(): void { this.design.cancel() }

  /**
   * New lines for the hour ahead. False when it is not time yet (or pets are off, or the pet is
   * not out, or another pet's lines are being written) — the renderer simply asks again later.
   */
  async voice(id: string, ctx: VoiceContext): Promise<boolean> {
    const pet = this.deps.store.get(id)
    if (!this.deps.store.enabled || pet === undefined || !pet.active || this.voiceRunner.busy) return false
    const last = Math.max(pet.voicedAt, this.voiceTried.get(id) ?? 0)
    if (this.now() - last < VOICE_INTERVAL_MS) return false
    this.voiceTried.set(id, this.now())
    const started = this.now()
    try {
      const stdout = await this.voiceRunner.run({
        prompt: buildVoicePrompt(pet.spec, ctx), model: pet.model, jsonSchema: LINES_JSON_SCHEMA,
        timeoutMs: this.deps.timeouts?.voice ?? 90_000, what: 'a pet\'s lines', tag: 'pet',
      })
      const raw = extractStructured(stdout)
      const lines = typeof raw === 'object' && raw !== null ? (raw as Record<string, unknown>).lines : undefined
      if (this.deps.store.get(id) === undefined) return false
      this.deps.store.setLines(id, lines, this.now())
      log.info('pets', 'voiced', { model: pet.model, ms: this.now() - started })
      this.deps.onChanged()
      return true
    } catch (e) {
      log.warn('pets', 'voice failed', { model: pet.model, ms: this.now() - started, error: errorMessage(e) })
      return false
    }
  }

  async chat(id: string, message: string): Promise<string> {
    const pet = this.deps.store.get(id)
    if (pet === undefined) throw new Error('No such pet.')
    const text = message.trim()
    if (text === '') throw new Error('Say something first.')
    if (this.chatRunner.busy) throw new Error(`${pet.spec.name} is still thinking.`)
    const past = this.history.get(id) ?? []
    const started = this.now()
    try {
      const stdout = await this.chatRunner.run({
        prompt: buildChatPrompt(pet.spec, past, text), model: pet.model,
        timeoutMs: this.deps.timeouts?.chat ?? 60_000, what: 'a reply', tag: 'pet',
      })
      const answer = extractText(stdout)
      const reply = answer === null ? '' : cleanReply(answer)
      if (reply === '') throw new Error(`${pet.spec.name} didn't answer. Try again.`)
      this.history.set(id, [...past, { from: 'you' as const, text }, { from: 'pet' as const, text: reply }].slice(-CHAT_HISTORY))
      log.info('pets', 'chat', { model: pet.model, ms: this.now() - started })
      return reply
    } catch (e) {
      log.warn('pets', 'chat failed', { model: pet.model, ms: this.now() - started, error: errorMessage(e) })
      throw e
    }
  }

  /**
   * A pet's remark on what Claude is doing. Null when it is not time for another (one every
   * `COMMENT_INTERVAL_MS` across all pets), pets are off, or the model had nothing usable to say.
   * `action` came through the renderer, so it is cleaned again here.
   */
  async comment(id: string, action: string): Promise<string | null> {
    const pet = this.deps.store.get(id)
    const what = cleanLine(action)
    if (!this.deps.store.enabled || pet === undefined || !pet.active || what === null || this.commentRunner.busy) return null
    if (this.now() - this.lastComment < COMMENT_INTERVAL_MS) return null
    this.lastComment = this.now()
    const started = this.now()
    try {
      const stdout = await this.commentRunner.run({
        prompt: buildCommentPrompt(pet.spec, what), model: pet.model,
        timeoutMs: this.deps.timeouts?.chat ?? 60_000, what: 'a remark', tag: 'pet',
      })
      const text = extractText(stdout)
      log.info('pets', 'comment', { model: pet.model, ms: this.now() - started })
      return text === null ? null : cleanLine(text.replace(/^["“]|["”]$/g, ''))
    } catch (e) {
      log.warn('pets', 'comment failed', { model: pet.model, ms: this.now() - started, error: errorMessage(e) })
      return null
    }
  }

  forget(id: string): void {
    this.history.delete(id)
    this.voiceTried.delete(id)
  }

  dispose(): void {
    this.design.cancel()
    this.voiceRunner.cancel()
    this.chatRunner.cancel()
    this.commentRunner.cancel()
  }
}
