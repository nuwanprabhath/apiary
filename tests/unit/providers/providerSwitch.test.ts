import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { asPtyId, asSessionId, PROVIDER_IDS, type ProviderId, type SessionId } from '@shared/domain/ids'
import { emptyChatState, type ChatState } from '@shared/domain/chat'
import type { ProviderReadiness, ProviderSwitch } from '@shared/domain/provider'
import { PROVIDERS } from '@shared/providers'
import { createClaudeHandover } from '../../../src/main/chat/claudeHandover'
import { HandoverError, type HandoverWriter, type ProviderAdapter } from '../../../src/main/providers/types'
import { CLOSING_LINE } from '../../../src/main/sessions/handover'
import { NOTE_WAIT_MS, ProviderSwitchService, type ProviderSwitchDeps } from '../../../src/main/sessions/providerSwitch'

const OLD = asSessionId('11111111-1111-4111-8111-111111111111')
const NEW = asSessionId('22222222-2222-4222-8222-222222222222')

let dir = ''
let file = ''
const TRANSCRIPT = `${JSON.stringify({ type: 'user', uuid: 'a', message: { role: 'user', content: 'THE-ASK' } })}\n`
beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), 'switch-'))
  file = join(dir, 'old.jsonl')
  writeFileSync(file, TRANSCRIPT)
})
afterAll(() => { rmSync(dir, { recursive: true, force: true }) })
afterEach(() => { vi.useRealTimers() })

interface World {
  from?: ProviderId
  readiness?: Partial<Record<ProviderId, ProviderReadiness>>
  off?: ProviderId[]
  writer?: HandoverWriter | null
  atLimit?: boolean
  busy?: boolean
  startFails?: boolean
  /** The old chat's title. */
  title?: string
  /** The new chat has no row yet: its program is still starting. */
  unscanned?: boolean
  /** What the new chat does with a message sent to it. */
  answer?: Partial<ChatState> | null
}

const writes = (text: string): HandoverWriter => ({ write: () => Promise.resolve(text) })

function world(w: World = {}) {
  const calls: string[] = []
  const listeners = new Set<(state: ChatState) => void>()
  const from = w.from ?? 'claude'
  const off = new Set(w.off ?? [])
  const adapter = (id: ProviderId): ProviderAdapter => ({
    id, chat: {}, handover: id === 'claude' ? (w.writer === undefined ? writes('CLAUDE-NOTE') : w.writer) : null,
    capabilities: PROVIDERS[id].capabilities,
  } as Partial<ProviderAdapter> as ProviderAdapter)
  const deps: ProviderSwitchDeps = {
    registry: {
      ofSession: () => adapter(from),
      get: adapter,
      isEnabled: (id) => !off.has(id),
      requireEnabled: (id) => { if (off.has(id)) throw new Error(`${id} is switched off`) },
      state: () => ({
        defaultProvider: 'claude',
        providers: PROVIDER_IDS.map((id) => ({
          id, enabled: !off.has(id), readiness: w.readiness?.[id] ?? 'ready', version: null, capabilities: PROVIDERS[id].capabilities, models: null,
        })),
      }),
    },
    store: {
      getSession: (id) => (id === OLD ? { cwd: dir, filePath: file, title: w.title ?? 'Fix billing', firstPrompt: null }
        : id === NEW && w.unscanned !== true ? { cwd: dir, filePath: file, title: null, firstPrompt: null } : null),
      getProject: () => ({ branch: 'main' }),
      setCustomTitle: (id, title) => { calls.push(`title ${id} ${title}`) },
      providers: { setLink: (to, parent) => { calls.push(`link ${to} ${parent}`) } },
    },
    loadText: () => Promise.resolve({ terminalMissing: false }),
    start: (_cwd, start) => {
      if (w.startFails === true) return Promise.reject(new Error('could not start'))
      calls.push(`start ${start.provider ?? ''} ${start.surface ?? ''}`)
      return Promise.resolve({ ptyId: asPtyId('new:1'), cwd: dir, label: 'app', provider: start.provider ?? 'claude', sessionId: NEW })
    },
    stop: () => { calls.push('stop'); return Promise.resolve() },
    busy: () => Promise.resolve(w.busy ?? false),
    atLimit: () => w.atLimit ?? false,
    send: (id, text) => {
      calls.push(`send ${id} ${text}`)
      if (w.answer === null) return
      const state = { ...emptyChatState(id), status: 'busy' as const }
      for (const l of listeners) l(state)
      for (const l of listeners) l({ ...state, status: 'idle', ...w.answer })
    },
    onState: (listener) => {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
    linked: () => { calls.push('linked') },
  }
  return { service: new ProviderSwitchService(deps), calls, deps }
}

const to = (patch: Partial<ProviderSwitch> = {}): ProviderSwitch => ({ provider: 'antigravity', handover: 'THE NOTE', agreedRecipient: 'antigravity', stopOld: false, ...patch })

describe('the handover a switch popup opens with', () => {
  it('has the draft with the conversation, and who can write a better note', async () => {
    const draft = await world().service.handover(OLD)
    expect(draft).toMatchObject({ from: OLD, writer: 'claude', noWriterReason: null })
    expect(draft.text).toContain('THE-ASK')
    expect(draft.text).toContain('Fix billing')
    expect(draft.text).toContain('main')
    expect(draft.carried).toBe('whole')
  })

  it.each([
    ['unsupported', { writer: null }],
    ['off', { off: ['claude' as const] }],
    ['signed-out', { readiness: { claude: 'signed-out' as const } }],
    ['limit', { atLimit: true }],
  ])('no writer: %s', async (reason, w: World) => {
    const h = world(w)
    expect(await h.service.handover(OLD)).toMatchObject({ writer: null, noWriterReason: reason })
    expect(await h.service.note(OLD)).toEqual({ ok: false, reason })
  })

  it('no writer at a known limit', async () => {
    const write = vi.fn()
    const h = world({ atLimit: true, writer: { write } })
    expect((await h.service.handover(OLD)).writer).toBeNull()
    await h.service.note(OLD)
    expect(write).not.toHaveBeenCalled()
  })

  it('refuses a session it does not know', async () => {
    await expect(world({ unscanned: true }).service.handover(NEW)).rejects.toThrow('Unknown session')
    expect(await world({ unscanned: true }).service.note(NEW)).toEqual({ ok: false, reason: 'failed' })
  })
})

describe('the old agent’s note', () => {
  it('goes before the conversation, and ends with the line that keeps the new agent waiting', async () => {
    const note = await world().service.note(OLD)
    if (!note.ok) throw new Error(note.reason)
    expect(note.text.indexOf('CLAUDE-NOTE')).toBeLessThan(note.text.indexOf('User: THE-ASK'))
    expect(note.text).toContain('CLAUDE-NOTE')
    expect(note.text.endsWith(CLOSING_LINE)).toBe(true)
  })

  it('a failure is an answer, not a rejection', async () => {
    const named = world({ writer: { write: () => Promise.reject(new HandoverError('offline')) } })
    expect(await named.service.note(OLD)).toEqual({ ok: false, reason: 'offline' })
    const other = world({ writer: { write: () => { throw new Error('boom') } } })
    expect(await other.service.note(OLD)).toEqual({ ok: false, reason: 'failed' })
  })

  /** Claude's own writer, over a process that runs until it is cancelled. */
  function hanging() {
    const cancelled: number[] = []
    let runs = 0
    const writer = createClaudeHandover({
      accounts: { launchEnv: () => ({}), accountOf: (_id: SessionId) => 'main' as never },
      oneShot: () => {
        const run = runs += 1
        let end: (e: Error) => void = () => {}
        return { run: () => new Promise<string>((_resolve, reject) => { end = reject }), cancel: () => { cancelled.push(run); end(new Error('killed')) } }
      },
    })
    return { writer, cancelled }
  }

  it('a second request for one session cancels the first', async () => {
    const { writer, cancelled } = hanging()
    const { service } = world({ writer })
    const first = service.note(OLD)
    const second = service.note(OLD)
    expect(await first).toEqual({ ok: false, reason: 'cancelled' })
    expect(cancelled).toEqual([1])
    await service.cancel(OLD)
    expect(await second).toEqual({ ok: false, reason: 'cancelled' })
    expect(cancelled).toEqual([1, 2])
  })
})

describe('switching', () => {
  const NAMED = `title ${NEW} CC to AG switch: Fix billing`

  it('a chat switched before keeps only its own words after the new switch', async () => {
    const h = world({ from: 'antigravity', title: 'CC to AG switch: Fix billing' })
    await h.service.switchProvider(OLD, to({ provider: 'claude', agreedRecipient: 'claude' }))
    expect(h.calls).toContain(`title ${NEW} AG to CC switch: Fix billing`)
  })

  it('names the new chat once it has a row, when its program is slow to start', async () => {
    const w: World = { unscanned: true }
    const h = world(w)
    await h.service.switchProvider(OLD, to())
    h.service.applyTitles()
    expect(h.calls).not.toContain(NAMED)
    w.unscanned = false
    h.service.applyTitles()
    h.service.applyTitles()
    expect(h.calls.filter((c) => c === NAMED)).toHaveLength(1)
  })

  it('opens the new chat, then stops the old turn, links them and sends the note', async () => {
    const h = world({ busy: true })
    const result = await h.service.switchProvider(OLD, to({ stopOld: true }))
    expect(h.calls).toEqual(['start antigravity chat', 'stop', `link ${NEW} ${OLD}`, NAMED, 'linked', `send ${NEW} THE NOTE`])
    expect(result).toMatchObject({ unsentNote: null, error: null, session: { sessionId: NEW, provider: 'antigravity' } })
    expect(readFileSync(file, 'utf8')).toBe(TRANSCRIPT)
  })

  it('sends nothing when there is no note, and stops nothing that was not asked for', async () => {
    const h = world()
    await h.service.switchProvider(OLD, to({ handover: null }))
    expect(h.calls).toEqual(['start antigravity chat', `link ${NEW} ${OLD}`, NAMED, 'linked'])
  })

  it('a new agent last seen signed out is still started: it may have been signed in since', async () => {
    const h = world({ readiness: { antigravity: 'signed-out' } })
    await h.service.switchProvider(OLD, to({ handover: null }))
    expect(h.calls).toEqual(['start antigravity chat', `link ${NEW} ${OLD}`, NAMED, 'linked'])
  })

  it.each([
    ['not found', { readiness: { antigravity: 'not-found' as const } }, to()],
    ['switched off', { off: ['antigravity' as const] }, to()],
    ['too old', { readiness: { antigravity: 'too-old' as const } }, to()],
    ['receiver', {}, to({ agreedRecipient: 'claude' })],
    ['already', {}, to({ provider: 'claude', agreedRecipient: 'claude' })],
  ])('refuses before anything starts: %s', async (_name, w: World, request) => {
    const h = world(w)
    await expect(h.service.switchProvider(OLD, request)).rejects.toThrow()
    expect(h.calls).toEqual([])
  })

  it('a failure to open stops and creates nothing', async () => {
    const h = world({ busy: true, startFails: true })
    await expect(h.service.switchProvider(OLD, to({ stopOld: true }))).rejects.toThrow('could not start')
    expect(h.calls).toEqual([])
  })

  it('a working session is refused unless it is stopped', async () => {
    const h = world({ busy: true })
    await expect(h.service.switchProvider(OLD, to())).rejects.toThrow('Claude is still working')
    expect(h.calls).toEqual([])
  })

  it('a second switch at once is refused', async () => {
    const h = world()
    const first = h.service.switchProvider(OLD, to())
    await expect(h.service.switchProvider(OLD, to())).rejects.toThrow('already being switched')
    await first
    expect(h.calls.filter((c) => c.startsWith('start'))).toHaveLength(1)
  })

  it.each([
    ['an error', { error: 'quota exhausted' }, 'quota exhausted'],
    ['an exit', { status: 'exited' as const, error: 'agy ended' }, 'agy ended'],
    ['a quota ending', { ended: { reason: 'quota' as const, error: null, resetsAtMs: null } }, 'The usage limit is reached'],
    ['a failed ending', { ended: { reason: 'failed' as const, error: 'NOT_FOUND (code 404)', resetsAtMs: null } }, 'NOT_FOUND (code 404)'],
  ])('a refused note comes back unsent: %s', async (_name, answer: Partial<ChatState>, error) => {
    const h = world({ answer })
    expect(await h.service.switchProvider(OLD, to())).toMatchObject({ unsentNote: 'THE NOTE', error, session: { sessionId: NEW } })
  })

  it('a note that cannot be sent comes back unsent', async () => {
    const h = world()
    h.deps.send = () => { throw new Error('no chat') }
    expect(await h.service.switchProvider(OLD, to())).toMatchObject({ unsentNote: 'THE NOTE', error: 'no chat' })
  })

  it('a reply that only quotes a limit still took the note', async () => {
    const live: ChatState['live'] = [{ uuid: 'l', role: 'assistant', timestampMs: 0, isSidechain: false, blocks: [{ type: 'text', text: "You've hit your 5-hour limit · resets 3pm" }] }]
    const h = world({ answer: { live, ended: { reason: 'done', error: null, resetsAtMs: null } } })
    expect(await h.service.switchProvider(OLD, to())).toMatchObject({ unsentNote: null, error: null })
  })

  it('waits no longer than 10 s for the note to be taken', async () => {
    vi.useFakeTimers()
    const h = world({ answer: null })
    let result: unknown = null
    const switching = h.service.switchProvider(OLD, to()).then((r) => { result = r })
    await vi.advanceTimersByTimeAsync(NOTE_WAIT_MS - 1)
    expect(result).toBeNull()
    await vi.advanceTimersByTimeAsync(1)
    await switching
    expect(result).toMatchObject({ unsentNote: null, error: null })
  })
})
