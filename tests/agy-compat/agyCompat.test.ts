import { existsSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { isRecord } from '@shared/guards'
import { Replay } from '../../src/main/providers/antigravity/conversations'
import { AGY_MODES, agyPermissionRequest, optionIdFor, stopReasonOf } from '../../src/main/providers/antigravity/acpEvents'
import { ShortLivedAgy } from '../../src/main/providers/antigravity/shortLived'
import { createAntigravityUsage } from '../../src/main/providers/antigravity/usage'
import { AgyLab, type LiveAgy } from './liveAgy'

/**
 * Apiary's own readers (`Replay`, `acpEvents`, `usage`) against the installed `agy`. Opt-in:
 * `npm run test:agy-compat`. It sends two short prompts. When all pass, the version is written to
 * `verified.json`.
 */
const VERIFIED = join(import.meta.dirname, 'verified.json')

/** What Apiary makes of the updates: each whole message's role and text. */
function said(updates: readonly unknown[]): { role: string; text: string }[] {
  const replay = new Replay()
  for (const update of updates) replay.update(update)
  return replay.messages().map((m) => ({ role: m.role, text: m.blocks.map((b) => (b.type === 'text' ? b.text : '')).join('') }))
}

describe.skipIf(process.env.APIARY_LIVE_AGY !== '1')('the installed agy (APIARY_LIVE_AGY=1)', () => {
  let lab: AgyLab
  let agy: LiveAgy
  let sessionId = ''
  let failed = false

  const prompt = (text: string): Promise<unknown> =>
    agy.client.request('session/prompt', { sessionId, prompt: [{ type: 'text', text }] }, { timeoutMs: null })

  beforeAll(async () => {
    lab = new AgyLab()
    agy = await lab.open()
  }, 60_000)

  afterEach(({ task }) => { if (task.result?.state !== 'pass') failed = true })

  afterAll(async () => {
    await lab.close()
    if (!failed) writeFileSync(VERIFIED, `${JSON.stringify({ agy: agy.version }, null, 2)}\n`)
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
    await agy.client.request('session/set_mode', { sessionId, modeId: AGY_MODES.manual })
    const asked: string[] = []
    lab.answerPermission = (params) => {
      asked.push(agyPermissionRequest(params, 'r1').toolName)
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

  it('reads its limits', async () => {
    const usage = createAntigravityUsage({ binary: () => lab.launcher, searchPath: false, now: Date.now, run: new ShortLivedAgy().run(60_000) })
    expect((await usage()).windows.length).toBeGreaterThan(0)
  })
})
