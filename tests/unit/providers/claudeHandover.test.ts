/**
 * The note Claude writes for another agent. The `claude` here is a stand-in behind
 * `spawnLoginShell`: it appends to the session file unless it was told to keep nothing, and
 * answers what each test says.
 */
import { EventEmitter } from 'node:events'
import { appendFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PassThrough } from 'node:stream'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { asSessionId } from '@shared/domain/ids'
import { createClaudeHandover, HANDOVER_TIMEOUT_MS } from '../../../src/main/chat/claudeHandover'
import { ClaudeOneShot } from '../../../src/main/claude/claudeOneShot'
import { HandoverError } from '../../../src/main/providers/types'
import { stubAccounts, WORK } from '../../fixtures/launchAccounts'

const SESSION = asSessionId('11111111-1111-4111-8111-111111111111')

interface Run { flags: string[]; prompt: string; env: Record<string, string> | undefined; signalled: boolean }

const claude = vi.hoisted((): { runs: unknown[]; answer: { code: number; stdout: string } | null; file: string } => ({ runs: [], answer: null, file: '' }))

vi.mock('../../../src/main/exec/spawnLoginShell', () => ({
  spawnLoginShell: (spec: { command: { flags: string[]; positional: string[] }; extraEnv?: Record<string, string> }) => {
    const run: Run = { flags: spec.command.flags, prompt: spec.command.positional[0] ?? '', env: spec.extraEnv, signalled: false }
    claude.runs.push(run)
    if (!run.flags.includes('--no-session-persistence')) appendFileSync(claude.file, '{"type":"user"}\n')
    const child = Object.assign(new EventEmitter(), { stdout: new PassThrough(), stderr: new PassThrough() })
    const answer = claude.answer
    const exited = new Promise<{ code: number }>((resolve) => {
      if (answer === null) return
      setImmediate(() => { child.stdout.write(answer.stdout); setImmediate(() => { resolve({ code: answer.code }) }) })
    })
    return { child, exited, signal: () => { run.signalled = true } }
  },
}))

let dir = ''
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'apiary-handover-'))
  claude.file = join(dir, `${SESSION}.jsonl`)
  writeFileSync(claude.file, '{"type":"summary"}\n')
  claude.runs = []
  claude.answer = { code: 0, stdout: JSON.stringify({ result: 'Goal: ship it.' }) }
})
afterEach(() => {
  vi.useRealTimers()
  rmSync(dir, { recursive: true, force: true })
})

const writer = () => createClaudeHandover({
  accounts: { ...stubAccounts(), accountOf: () => WORK, launchEnv: (account) => ({ CLAUDE_CONFIG_DIR: `/accounts/${account}` }) },
  oneShot: () => new ClaudeOneShot({ claudeBin: () => null }),
})
const run = (): Run => claude.runs[0] as Run
const reasonOf = async (note: Promise<string>): Promise<string> => {
  const error: unknown = await note.then(() => null, (e: unknown) => e)
  if (!(error instanceof HandoverError)) throw new Error('not a handover failure')
  return error.reason
}
const write = (signal = new AbortController().signal): Promise<string> => writer().write(SESSION, signal)

describe('Claude\'s handover note', () => {
  it('leaves the session file as it was', async () => {
    await expect(write()).resolves.toBe('Goal: ship it.')
    expect(readFileSync(claude.file, 'utf8')).toBe('{"type":"summary"}\n')
  })

  it('is asked of a copy of the session, with no tools, under the session\'s account', async () => {
    await write()
    expect(run().flags.join(' ')).toContain(`--resume ${SESSION} --fork-session --tools  `)
    expect(run().env).toEqual({ CLAUDE_CONFIG_DIR: `/accounts/${WORK}` })
    for (const heading of ['Goal', 'Decisions', 'Files changed', 'What is left', 'Open questions']) expect(run().prompt).toContain(heading)
  })

  it.each([
    ['a usage limit is reported as a limit', 'You\'ve hit your session limit · resets 3pm', 'limit'],
    ['a sign-in problem is reported as signed out', 'Invalid API key · Please run /login', 'signed-out'],
    ['no network is reported as offline', 'API Error: Connection error.', 'offline'],
    ['anything else is reported as failed', 'API Error: 500', 'failed'],
  ])('%s', async (_name, said, reason) => {
    claude.answer = { code: 1, stdout: JSON.stringify({ is_error: true, result: said }) }
    await expect(reasonOf(write())).resolves.toBe(reason)
  })

  it('gives up after a minute, and ends the process', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    claude.answer = null
    const failed = reasonOf(write())
    await vi.advanceTimersByTimeAsync(HANDOVER_TIMEOUT_MS)
    await expect(failed).resolves.toBe('timeout')
    expect(HANDOVER_TIMEOUT_MS).toBe(60_000)
    expect(run().signalled).toBe(true)
  })

  it('ends the process when the caller gives up', async () => {
    claude.answer = null
    const caller = new AbortController()
    const failed = reasonOf(write(caller.signal))
    caller.abort()
    await expect(failed).resolves.toBe('cancelled')
    expect(run().signalled).toBe(true)
  })

  it('starts nothing for a caller that already gave up', async () => {
    await expect(reasonOf(write(AbortSignal.abort()))).resolves.toBe('cancelled')
    expect(claude.runs).toEqual([])
  })
})
