/** Turns that failed while the program reports a normal end: agy's, from recordings and hand-written samples, and Claude's at a limit. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ChatState } from '@shared/domain/chat'
import { asSessionId } from '@shared/domain/ids'
import { ChatManager } from '../../../src/main/chat/chatManager'
import { createAntigravityChat } from '../../../src/main/providers/antigravity/chat'
import { errorEnd, noticeStart, turnFailure } from '../../../src/main/providers/antigravity/acpFailure'
import type { ChatEngine } from '../../../src/main/providers/types'
import { noteDelivery } from '../../../src/main/sessions/noteDelivery'
import { claudeChatOf } from '../../fixtures/claudeChatOf'
import { stubAccounts } from '../../fixtures/launchAccounts'
import { AGY_ID, antigravityDeps, ScriptedAgy } from '../../fixtures/scriptedAgy'
import { messageStart, RESULT, ScriptedClaude, settled, spawning } from '../../fixtures/scriptedClaude'

const NOW = 1_000_000
const H = 3_600_000
const QUOTA = 'Individual quota reached. Please upgrade your subscription to increase your limits. Resets in 4h33m33s.'
const NOT_FOUND = 'NOT_FOUND (code 404): Requested entity was not found.'

/** The pieces of one message, read as the end of a turn. */
function read(pieces: string[], alone = false) {
  let text = ''
  let at: number | null = null
  for (const piece of pieces) {
    at = noticeStart(text, piece) ?? at
    text += piece
  }
  return turnFailure(text, at, alone, NOW)
}

describe('a notice agy ends a failed turn with', () => {
  it.each([
    ['alone', [`\n⚠ ${NOT_FOUND}\n`]],
    ['alone, with no line ends', [`⚠ ${NOT_FOUND}`]],
    ['alone, in pieces', ['\n⚠ NOT_FOUND (code', ' 404): Requested entity was not found.\n']],
    ['after the agent\'s words', ['I will run the tests.', `\n⚠ ${NOT_FOUND}\n`]],
    ['after warnings it had recovered from', ['\n⚠ API error (attempt 1): Error 503\n', `\n⚠ ${NOT_FOUND}\n`]],
  ])('fails the turn: %s', (_name, pieces) => {
    expect(read(pieces)).toEqual({ reason: 'failed', error: NOT_FOUND, resetsAtMs: null })
  })

  it.each([
    'agent executor error: generating and executing: boom', 'Agent execution terminated due to error.',
    'There was a network issue connecting to the server, please try again.', 'UNAVAILABLE (code 503): RESOURCE_EXHAUSTED on this server',
  ])('fails the turn: %s', (text) => {
    expect(read([`\n⚠ ${text}\n`])).toMatchObject({ reason: 'failed', error: text })
  })

  it('in words Apiary does not know counts only when the turn holds nothing else', () => {
    expect(read(['\n⚠ The flux capacitor failed.\n'], true)).toMatchObject({ reason: 'failed', error: 'The flux capacitor failed.' })
    expect(read(['\n⚠ The flux capacitor failed.\n'])).toBeNull()
    expect(read(['\n⚠\ufe0f The flux capacitor failed.\n'], true)).toMatchObject({ reason: 'failed', error: 'The flux capacitor failed.' })
  })

  it.each([
    [QUOTA, 4 * H + 33 * 60_000 + 33_000],
    ['Individual quota reached. Resets in 40s.', 40_000],
    ['Individual quota reached. Resets in 102h19m11s.', 102 * H + 19 * 60_000 + 11_000],
    ['Weekly quota reached. Your limit will reset. Resets in 4 hours, 33 minutes.', 4 * H + 33 * 60_000],
  ])('%s', (text, ms) => {
    expect(read([`\n⚠ ${text}\nError ID: 9c0d4982-6\n`])).toEqual({ reason: 'quota', error: text, resetsAtMs: NOW + ms })
  })

  it('a limit with no time given has no reset time', () => {
    expect(read(['⚠ RESOURCE_EXHAUSTED (code 429): Try again later.'])).toMatchObject({ reason: 'quota', resetsAtMs: null })
  })
})

describe('the agent\'s own words', () => {
  it.each([
    ['an error quoted at the end', ['The log ends with this line:\n', '⚠ NOT_FOUND (code 404): ', 'Requested entity was not found.\n']],
    ['an error quoted in a sentence', [`It printed "⚠ ${NOT_FOUND}" and stopped.`]],
    ['an error in a code block', [`The log says:\n\n\`\`\`\n⚠ ${NOT_FOUND}\n\`\`\`\n`]],
    ['an error followed by more words', ['The log:', `\n⚠ ${NOT_FOUND}\n`, 'It means the model is gone.']],
    ['a list of warnings', ['Done.\n\n- ⚠ quota reached is not handled\n- ✓ the rest is\n']],
    ['lines that begin with the sign', ['⚠ Slow\n⚠ Untested\n']],
    ['a caution at the end', ['All 12 tests pass.', '\n⚠ Back up the database before you deploy.\n']],
    ['a caution alone', ['⚠ Back up the database first.']],
    ['a caution about a quota', ['Done.', '\n⚠ The disk quota reached 90 %.\n']],
    ['no words', ['']],
  ])('is a finished turn: %s', (_name, pieces) => {
    expect(read(pieces)).toBeNull()
  })

  it('a caution alone is a finished turn when nothing else was said', () => {
    expect(read(['⚠️ Back up the database first.'], true)).toBeNull()
  })
})

it('a rejected prompt is quota when it names a limit, else failed, with its text', () => {
  expect(errorEnd(new Error('Weekly quota limit reached'), NOW)).toEqual({ reason: 'quota', error: 'Weekly quota limit reached', resetsAtMs: null })
  expect(errorEnd(new Error('Quota exceeded, resets in 1h'), NOW)).toMatchObject({ reason: 'quota', resetsAtMs: NOW + H })
  expect(errorEnd(new Error('boom'), NOW)).toEqual({ reason: 'failed', error: 'boom', resetsAtMs: null })
})

const ID = asSessionId(AGY_ID)

/** An agy chat, and every state it announces. */
async function agyChat(...agys: ScriptedAgy[]) {
  const [agy = new ScriptedAgy()] = agys
  const world = antigravityDeps(agy, ...agys.slice(1))
  const listeners = new Set<(state: ChatState) => void>()
  const pending = createAntigravityChat(world.deps).create?.(
    { cwd: '/work', account: null, policy: null, extra: null, options: {}, forkOf: null, named: asSessionId },
    { changed: (state) => { for (const l of listeners) l(state) }, moved: () => {} }, new AbortController().signal,
  )
  const failed = pending?.then(() => null, (e: unknown) => String(e))
  await vi.advanceTimersByTimeAsync(0)
  const onState = (l: (state: ChatState) => void) => { listeners.add(l); return () => { listeners.delete(l) } }
  return { ...world, agy, engine: () => pending as Promise<ChatEngine>, failed, onState }
}

describe('an Antigravity chat', () => {
  beforeEach(() => { vi.useFakeTimers() })
  afterEach(() => { vi.useRealTimers() })

  async function turn(sample: string, stopReason?: string) {
    const world = await agyChat()
    const engine = await world.engine()
    engine.send('Run the tests')
    await vi.advanceTimersByTimeAsync(0)
    world.agy.replay(sample)
    world.agy.endTurn(0, stopReason)
    await vi.advanceTimersByTimeAsync(0)
    return engine.current
  }

  it('out of quota ends as a limit with its reset time', async () => {
    const state = await turn('by-hand-quota-as-text')
    expect(state).toMatchObject({ status: 'idle', ended: { reason: 'quota', error: QUOTA } })
    expect(state.ended?.resetsAtMs).toBe(Date.now() + 4 * H + 33 * 60_000 + 33_000)
  })

  it('out of quota is a limit too when agy calls it a refusal, and a stop stays a stop', async () => {
    expect((await turn('by-hand-quota-as-text', 'refusal')).ended?.reason).toBe('quota')
    expect((await turn('by-hand-quota-as-text', 'cancelled')).ended?.reason).toBe('interrupted')
  })

  it('that fails after some work ends as failed, and keeps what was said', async () => {
    const state = await turn('by-hand-failure-as-text')
    expect(state.ended).toEqual({ reason: 'failed', error: NOT_FOUND, resetsAtMs: null })
    expect(JSON.stringify(state.live)).toContain('I will run the tests first.')
  })

  it.each([
    ['network-lost', 'There was a network issue connecting to the server, please try again.'],
    ['no-network-at-start', 'failed to construct executor: plan model not specified; you must specify a valid model'],
  ])('that agy ended normally without reaching its server failed, in agy\'s words: %s', async (sample, error) => {
    expect((await turn(sample)).ended).toEqual({ reason: 'failed', error, resetsAtMs: null })
  })

  const notes = (state: ChatState) => state.live.flatMap((m) => m.blocks.flatMap((b) => (b.type === 'recap' ? [b.text] : [])))

  it('whose answer Apiary cannot read says so, with the version', async () => {
    const state = await turn('by-hand-renamed-update')
    expect(notes(state)).toEqual([expect.stringMatching(/^agy 1\.6\.3 answered in a way Apiary cannot read/)])
    expect(state.ended?.reason).toBe('done')
  })

  it('that answered says nothing about one update it did not know', async () => {
    expect(notes(await turn('by-hand-unknown-update'))).toEqual([])
  })

  it('that leaves two prompts open after a failure ends the turn and opens agy again', async () => {
    const second = new ScriptedAgy()
    const { agy, engine: opened } = await agyChat(new ScriptedAgy(), second)
    const engine = await opened()
    engine.send('one')
    engine.send('two')
    await vi.advanceTimersByTimeAsync(0)
    agy.text(`\n⚠ ${NOT_FOUND}\n`)
    await vi.advanceTimersByTimeAsync(19_000)
    expect(engine.current.status).toBe('busy')
    await vi.advanceTimersByTimeAsync(1_000)
    expect(engine.current.ended).toMatchObject({ reason: 'failed', error: NOT_FOUND })
    expect(agy.stopped).toBe(true)
    await vi.waitFor(() => { expect(second.calls('session/load')).toHaveLength(1) })
  })

  it('refuses a handover note out of quota, and takes it once the agent answers', async () => {
    const deliver = async (pieces: string[]): Promise<string | null> => {
      const { agy, engine: opened, onState } = await agyChat()
      const engine = await opened()
      const taken = noteDelivery({ send: (_id, text) => { engine.send(text) }, onState }, ID, 'THE NOTE')
      await vi.advanceTimersByTimeAsync(0)
      for (const piece of pieces) agy.text(piece)
      agy.endTurn()
      await vi.advanceTimersByTimeAsync(0)
      return taken
    }
    expect(await deliver([`\n⚠ ${QUOTA}\n`])).toBe(QUOTA)
    expect(await deliver(['Ready when ', 'you are.'])).toBeNull()
  })

  it('with an agy too old to run two of is refused before it makes a conversation', async () => {
    const old = new ScriptedAgy({ initialize: (m, a) => { a.result(m, { agentCapabilities: { loadSession: true }, agentInfo: { version: '1.5.20' } }) } })
    const { agy, failed, reports } = await agyChat(old)
    expect(await failed).toMatch(/agy 1\.5\.20 is too old: Apiary needs 1\.6\.1.*agy update/)
    expect(agy.calls('session/new')).toEqual([])
    expect(agy.stopped).toBe(true)
    expect(reports.at(-1)).toEqual({ readiness: 'too-old' })
  })
})

describe('a Claude chat at a usage limit', () => {
  const SESSION = asSessionId('11111111-2222-3333-4444-555555555555')
  const LINE = "You've hit your 5-hour limit · resets 3pm"
  const limited = (over: Record<string, unknown> = {}) => ({
    type: 'assistant', uuid: 'l1', error: 'rate_limit', message: { id: 'm', role: 'assistant', model: '<synthetic>', content: [{ type: 'text', text: LINE }] }, ...over,
  })
  const event = (status: string) => ({
    type: 'rate_limit_event',
    rate_limit_info: { status, rateLimitType: 'five_hour', unifiedWindows: { five_hour: { utilization: 1, resetsAt: 1_797_496_200, status }, seven_day: { utilization: 0.4, resetsAt: 1_798_041_600, status: 'allowed' } } },
  })

  function claudeChat() {
    const claude = new ScriptedClaude()
    const listeners = new Set<(state: ChatState) => void>()
    const manager = new ChatManager({
      chatOf: claudeChatOf({ claudeBin: () => 'claude', accounts: stubAccounts(), spawn: spawning(claude).spawn }),
      accounts: stubAccounts(), onChange: (state) => { for (const l of listeners) l(state) },
    })
    manager.start(SESSION, '/')
    const onState = (l: (state: ChatState) => void) => { listeners.add(l); return () => { listeners.delete(l) } }
    return { claude, manager, ended: () => manager.state(SESSION)?.ended, onState }
  }

  it('ends as a limit with the reset time of the window that refused, until the next message', async () => {
    const { claude, manager, ended } = claudeChat()
    manager.send(SESSION, 'one')
    await claude.says(event('rejected'), limited(), RESULT)
    expect(ended()).toEqual({ reason: 'quota', error: LINE, resetsAtMs: 1_797_496_200_000 })
    manager.send(SESSION, 'two')
    expect(ended()).toBeNull()
  })

  it('has no reset time when no window refused, and any other turn has no ending', async () => {
    const { claude, manager, ended } = claudeChat()
    manager.send(SESSION, 'one')
    await claude.says(event('allowed'), limited(), RESULT)
    expect(ended()).toMatchObject({ reason: 'quota', resetsAtMs: null })
    manager.send(SESSION, 'two')
    await claude.says(messageStart, limited({ uuid: 'l2', error: undefined }), RESULT)
    expect(ended()).toBeNull()
    manager.send(SESSION, 'three')
    await claude.says(limited({ uuid: 'l3', parent_tool_use_id: 't1' }), RESULT)
    expect(ended()).toBeNull()
  })

  it('refuses a handover note', async () => {
    const { claude, manager, onState } = claudeChat()
    const taken = noteDelivery({ send: (id, text) => { manager.send(id, text) }, onState }, SESSION, 'THE NOTE')
    await claude.says(event('rejected'), limited(), RESULT)
    await settled()
    expect(await taken).toBe(LINE)
  })
})
