import { describe, expect, it, vi } from 'vitest'
import { codexReadiness, probeCodex, signInFromAccount, signInFromStatus, versionIn, versionOfServer } from '../../../../src/main/providers/codex/probe'
import { ChatStopError } from '../../../../src/main/providers/program/chatStop'
import type { RunOutput } from '../../../../src/main/providers/program/programRuns'

const ran = (change: Partial<RunOutput> = {}): RunOutput => ({ found: true, code: 0, out: '', err: '', ...change })

describe('the version', () => {
  it.each([
    ['codex-cli 0.180.0\n', '0.180.0'], ['Welcome back!\ncodex-cli 0.181.0-alpha.2\n', '0.181.0-alpha.2'], ['codex-cli', null], ['', null], ['codex-cli v1', null],
  ])('in %o is %s', (printed, version) => { expect(versionIn(printed)).toBe(version) })

  it('of a running server is in its user agent', () => {
    expect(versionOfServer({ userAgent: 'apiary/0.180.0 (Mac OS 27.3.0; arm64) xterm' })).toBe('0.180.0')
    for (const answer of [{ userAgent: 'Codex' }, { userAgent: 3 }, null]) expect(versionOfServer(answer)).toBeNull()
  })

  it.each([
    ['0.180.0', 'ready'], ['0.180.1', 'ready'], ['0.1000.0', 'ready'], ['1.0.0', 'ready'], ['0.181.0-alpha.1', 'ready'], ['0.180.0+build', 'ready'],
    ['0.179.9', 'too-old'], ['0.99.0', 'too-old'], ['0.180.0-alpha.1', 'too-old'], ['nightly', 'ready'], [null, 'ready'],
  ])('%s is %s', (version, readiness) => { expect(codexReadiness(version)).toBe(readiness) })
})

describe('the sign-in', () => {
  it.each([
    [{ code: 0, err: 'Logged in using ChatGPT' }, 'signed-in'], [{ code: 0, err: 'API key configured - sk-proj-***ABCDE' }, 'signed-in'], [{ code: 1, err: 'Not logged in\n' }, 'signed-out'],
    [{ code: 1, err: 'Error checking login status: no such file' }, 'unknown'], [{ code: null, err: '' }, 'unknown'], [{ code: 2, err: 'Not logged in' }, 'unknown'],
  ])('%o is %s', (output, signIn) => { expect(signInFromStatus(output)).toBe(signIn) })

  it.each([
    [{ account: null, requiresOpenaiAuth: true }, 'signed-out'], [{ account: { type: 'apiKey' }, requiresOpenaiAuth: true }, 'signed-in'],
    [{ account: null, requiresOpenaiAuth: false }, 'signed-in'], [{ account: { type: 'somethingNew' } }, 'signed-in'], [{ account: null }, 'unknown'], [{}, 'unknown'], [null, 'unknown'],
  ])('%o is %s', (answer, signIn) => { expect(signInFromAccount(answer)).toBe(signIn) })
})

describe('looking for Codex', () => {
  const probed = async (version: RunOutput, status = ran()) => {
    const run = vi.fn((args: readonly string[]) => Promise.resolve(args[0] === '--version' ? version : status))
    return { answer: await probeCodex(run), asked: run.mock.calls.map(([args]) => args.join(' ')) }
  }

  it('finds one that is ready, or signed out, by two runs that spend nothing', async () => {
    const found = ran({ out: 'codex-cli 0.180.0' })
    await expect(probed(found)).resolves.toEqual({ answer: { readiness: 'ready', version: '0.180.0' }, asked: ['--version', 'login status'] })
    expect((await probed(found, ran({ code: 1, err: 'Not logged in' }))).answer).toEqual({ readiness: 'signed-out', version: '0.180.0' })
    expect((await probed(found, ran({ code: null }))).answer.readiness).toBe('ready')
  })

  it('asks no further about one it cannot use', async () => {
    await expect(probed(ran({ out: 'codex-cli 0.90.0' }))).resolves.toEqual({ answer: { readiness: 'too-old', version: '0.90.0' }, asked: ['--version'] })
  })

  it.each([[ran({ out: 'something else' })], [ran({ code: 1, out: 'codex-cli 0.180.0' })], [ran({ code: null })]])(
    'one that hangs, fails or says another thing may start, with no version: %o', async (said) => {
      await expect(probed(said)).resolves.toEqual({ answer: { readiness: 'ready', version: null }, asked: ['--version'] })
    })

  it('says when there is none to ask', async () => {
    expect((await probed(ran({ found: false, code: 127 }))).answer).toEqual({ readiness: 'not-found', version: null })
    await expect(probeCodex(() => Promise.reject(new ChatStopError('program-not-found', 'Codex was not found')))).resolves.toEqual({ readiness: 'not-found', version: null })
    // A shell that could not be started says nothing of Codex.
    await expect(probeCodex(() => Promise.reject(new Error('spawn ENOENT')))).resolves.toEqual({ readiness: 'ready', version: null })
  })
})
