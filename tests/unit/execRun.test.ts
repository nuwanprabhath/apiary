import { describe, it, expect, vi } from 'vitest'
import { createExec, createExecWithStderr } from '../../src/main/exec/run'
import { log } from '../../src/main/log/logger'

describe('createExec', () => {
  it('resolves to stdout on success', async () => {
    const exec = createExec()
    const out = await exec(process.execPath, ['-e', 'process.stdout.write("hi")'], process.cwd())
    expect(out).toBe('hi')
  })

  it('throws with stderr text when the process fails and writes to stderr', async () => {
    const exec = createExec()
    await expect(exec(
      process.execPath,
      ['-e', 'process.stderr.write("boom"); process.exit(1)'],
      process.cwd(),
    )).rejects.toThrow('boom')
  })

  it('prefers stderr over stdout when both are present', async () => {
    const exec = createExec()
    await expect(exec(
      process.execPath,
      ['-e', 'process.stdout.write("out"); process.stderr.write("err"); process.exit(1)'],
      process.cwd(),
    )).rejects.toThrow(/^err/)
  })

  it('falls back to the error message when neither stream has anything', async () => {
    const exec = createExec()
    await expect(exec('/no/such/binary-at-all', [], process.cwd())).rejects.toThrow()
  })

  it('respects an injected timeout', async () => {
    const exec = createExec({ timeoutMs: 50 })
    await expect(exec(
      process.execPath,
      ['-e', 'setTimeout(() => {}, 5000)'],
      process.cwd(),
    )).rejects.toThrow()
  })

  it('says a command timed out, and after how long', async () => {
    const exec = createExec({ timeoutMs: 50 })
    await expect(exec(
      process.execPath,
      ['-e', 'setTimeout(() => {}, 5000)'],
      process.cwd(),
    )).rejects.toThrow(/^timed out after 0\.05 s/)
  })

  it('does not call too much output a timeout', async () => {
    const exec = createExec({ maxBuffer: 10, timeoutMs: 60_000 })
    const failure = exec(process.execPath, ['-e', 'process.stdout.write("x".repeat(100))'], process.cwd())
    await expect(failure).rejects.toThrow()
    await expect(failure).rejects.not.toThrow('timed out')
  })

  it('ends a command that ignores SIGTERM at the timeout when given SIGKILL', async () => {
    const exec = createExec({ timeoutMs: 100, killSignal: 'SIGKILL' })
    const startedAt = Date.now()
    await expect(exec(
      process.execPath,
      ['-e', 'process.on("SIGTERM", () => {}); setTimeout(() => {}, 5000)'],
      process.cwd(),
    )).rejects.toThrow()
    expect(Date.now() - startedAt).toBeLessThan(3000)
  })
})

describe('what createExec logs of a failure', () => {
  const fail = ['-e', 'console.error("written"); process.exit(7)', 'argument']
  const lineFor = async (logAs?: string): Promise<string> => {
    const debug = vi.spyOn(log, 'debug').mockImplementation(() => {})
    try {
      await createExec(logAs === undefined ? {} : { logAs })(process.execPath, fail, process.cwd()).catch(() => 'failed')
      return JSON.stringify(debug.mock.calls)
    } finally { debug.mockRestore() }
  }

  it('the file, the arguments and what it wrote', async () => {
    const line = await lineFor()
    for (const part of [process.execPath, 'argument', 'written']) expect(line).toContain(part)
  })

  it('with logAs, only that name and the exit code', async () => {
    const line = await lineFor('disk')
    expect(line).toContain('disk')
    expect(line).toContain('7')
    for (const part of [process.execPath, 'argument', 'written']) expect(line).not.toContain(part)
  })
})

describe('createExecWithStderr', () => {
  it('resolves with stderr as well as stdout, on success', async () => {
    const exec = createExecWithStderr()
    const out = await exec(process.execPath, ['-e', 'process.stdout.write("o"); process.stderr.write("report")'], process.cwd())
    expect(out).toEqual({ stdout: 'o', stderr: 'report' })
  })

  it('throws like createExec: the message is stderr first', async () => {
    const exec = createExecWithStderr()
    await expect(exec(process.execPath, ['-e', 'process.stderr.write("boom"); process.exit(1)'], process.cwd())).rejects.toThrow('boom')
  })
})
