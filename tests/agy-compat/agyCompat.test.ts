import { existsSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeAll, beforeEach, describe, expect, it, type TestContext } from 'vitest'
import { isRecord } from '@shared/guards'
import { PROVIDERS } from '@shared/providers'
import { Replay } from '../../src/main/providers/acp/acpConversations'
import { AcpUpdates, optionIdFor, permissionRequest, stopReasonOf } from '../../src/main/providers/acp/acpEvents'
import { agyWords, antigravityDialect } from '../../src/main/providers/antigravity/dialect'
import { turnFailure } from '../../src/main/providers/antigravity/acpFailure'
import { ShortLivedAgy } from '../../src/main/providers/antigravity/shortLived'
import { createAntigravityUsage } from '../../src/main/providers/antigravity/usage'
import { liveRecord, PROVIDER_CHECKS } from '../../scripts/provider-compat.mjs'
import { AgyLab, type LiveAgy } from './liveAgy'

/**
 * Apiary's own readers (`Replay`, `acpEvents`, `usage`) against the installed `agy`. Opt-in:
 * `npm run test:agy-compat`. It sends two short prompts, and one that cannot leave the machine. When every case ran and passed, the version
 * is written to `verified.json`, which a release reads.
 */
const VERIFIED = join(import.meta.dirname, 'verified.json')
const KEY = PROVIDER_CHECKS.antigravity?.live?.key ?? ''

/** What Apiary makes of the updates: each whole message's role and text. */
function said(updates: readonly unknown[]): { role: string; text: string }[] {
  const replay = new Replay(antigravityDialect, () => '')
  for (const update of updates) replay.hear({ update: update })
  return replay.messages().map((m) => ({ role: m.role, text: m.blocks.map((b) => (b.type === 'text' ? b.text : '')).join('') }))
}

describe.skipIf(process.env.APIARY_LIVE_AGY !== '1')('the installed agy (APIARY_LIVE_AGY=1)', () => {
  let lab: AgyLab
  let agy: LiveAgy
  let sessionId = ''
  /** Every case of this run, the filtered-out ones too. */
  let cases: TestContext['task']['suite']

  const prompt = (text: string): Promise<unknown> =>
    agy.client.request('session/prompt', { sessionId, prompt: [{ type: 'text', text }] }, { timeoutMs: null })

  beforeAll(async () => {
    lab = new AgyLab()
    agy = await lab.open()
  }, 60_000)

  beforeEach(({ task }) => { cases = task.suite })

  afterAll(async () => {
    await lab.close()
    const states = cases?.tasks.map((task) => task.result?.state) ?? []
    const record = liveRecord(KEY, agy.version, states, new Date().toISOString().slice(0, 10))
    if (record !== null) writeFileSync(VERIFIED, `${JSON.stringify(record, null, 2)}\n`)
  })

  it('says which version it is', () => {
    expect(agy.version).toMatch(/^\d+\.\d+/)
  })

  it('answers a message', async () => {
    const made = await agy.client.request('session/new', { cwd: lab.cwd, mcpServers: [] })
    if (!isRecord(made) || typeof made.sessionId !== 'string') throw new Error('no session id')
    sessionId = made.sessionId
    const result = await prompt('Reply with only the word HERON')
    expect(stopReasonOf(result, false)).toBe('done')
    expect(said(agy.updates).filter((m) => m.role === 'assistant').map((m) => m.text).join('')).toContain('HERON')
  })

  it('in Manual asks before it runs a command, and runs it once allowed', async () => {
    await agy.client.request('session/set_mode', { sessionId, modeId: agyWords.modes.manual })
    const asked: string[] = []
    lab.answerPermission = (params) => {
      asked.push(permissionRequest(params, agyWords.tools).toolName)
      return { outcome: { outcome: 'selected', optionId: optionIdFor(params, { behavior: 'allow' }) } }
    }
    const result = await prompt('Run the command: touch ran.txt. Then stop, no commentary.')
    expect(stopReasonOf(result, false)).toBe('done')
    expect(asked).toEqual(['Bash'])
    expect(existsSync(join(lab.cwd, 'ran.txt'))).toBe(true)
  })

  it('replays the conversation to a new process', async () => {
    agy = await lab.open()
    await agy.client.request('session/load', { sessionId, cwd: lab.cwd, mcpServers: [] }, { timeoutMs: 120_000 })
    const messages = said(agy.updates)
    expect(messages[0]).toEqual({ role: 'user', text: 'Reply with only the word HERON' })
    expect(messages.some((m) => m.role === 'assistant' && m.text.includes('HERON'))).toBe(true)
  })

  it('reads the question about a new folder as waiting', async () => {
    expect(PROVIDERS.antigravity.screen.explain(await lab.trustQuestion(), 0, Date.now(), true).status).toBe('waiting')
  })

  it('reads a turn that could not reach the server as failed, though agy ends it normally', async () => {
    const offline = await lab.open(true)
    const made = await offline.client.request('session/new', { cwd: lab.cwd, mcpServers: [] })
    if (!isRecord(made)) throw new Error('no session')
    const result = await offline.client.request('session/prompt', { sessionId: made.sessionId, prompt: [{ type: 'text', text: 'Reply with only the word HERON' }] }, { timeoutMs: null })
    expect(stopReasonOf(result, false)).toBe('done')
    const updates = new AcpUpdates({ replay: false, nativeId: () => '', newId: () => 'm', now: Date.now }, agyWords)
    for (const update of offline.updates) updates.update(update)
    const last = updates.lastWords
    expect(last === null ? null : turnFailure(last.text, last.noticeAt, last.alone, Date.now())).toMatchObject({ reason: 'failed' })
  })

  it('reads its limits', async () => {
    const usage = createAntigravityUsage({ binary: () => lab.launcher, searchPath: false, now: Date.now, run: new ShortLivedAgy().run(60_000) })
    expect((await usage()).windows.length).toBeGreaterThan(0)
  })
})
