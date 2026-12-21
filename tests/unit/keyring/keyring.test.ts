import { mkdtempSync, rmSync } from 'node:fs'
import { createServer, type Server } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PassThrough } from 'node:stream'
import type { ReadStream } from 'node:tty'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { askToUnlock } from '../../../src/main/keyring/askToUnlock'
import { KeyringLock, keyringIsLocked } from '../../../src/main/keyring/keyringLock'
import { readSecret } from '../../../src/main/keyring/readSecret'
import { unlockKeyring, type UnlockResult } from '../../../src/main/keyring/unlockKeyring'

describe('whether the keyring is locked', () => {
  it('reads the answer of busctl, and takes no answer as not locked', async () => {
    expect(await keyringIsLocked(async () => 'b true\n')).toBe(true)
    expect(await keyringIsLocked(async () => 'b false\n')).toBe(false)
    expect(await keyringIsLocked(async () => { throw new Error('busctl: not found') })).toBe(false)
  })

  it('with no display, holds everyone back until it is unlocked, then never asks again', async () => {
    let locked = true
    const isLocked = vi.fn(async () => locked)
    const lock = new KeyringLock({ noDisplay: true, isLocked, pollMs: 1 })
    let ready = 0
    const waiting = [lock.ready(), lock.ready()].map((p) => p.then(() => { ready++ }))
    await vi.waitFor(() => { expect(isLocked.mock.calls.length).toBeGreaterThan(2) })
    expect(ready).toBe(0)
    expect(await lock.isLocked()).toBe(true)
    locked = false
    await Promise.all(waiting)
    const asked = isLocked.mock.calls.length
    expect(await lock.ready()).toBe(true)
    expect(await lock.isLocked()).toBe(false)
    expect(isLocked.mock.calls.length).toBe(asked)
  })

  it('with a display, holds nothing back: the desktop asks for the password itself', async () => {
    const lock = new KeyringLock({ noDisplay: false, isLocked: async () => true })
    expect(await lock.ready()).toBe(true)
    expect(await lock.isLocked()).toBe(false)
  })

  it('lets go when Apiary quits, without calling the keyring open', async () => {
    const lock = new KeyringLock({ noDisplay: true, isLocked: async () => true, pollMs: 60_000 })
    const ready = lock.ready()
    await Promise.resolve()
    lock.stop()
    expect(await ready).toBe(false)
  })
})

describe('unlocking over the control socket', () => {
  let server: Server | null = null
  let dir = ''
  afterEach(() => { server?.close(); server = null; if (dir !== '') rmSync(dir, { recursive: true, force: true }) })

  /** A keyring daemon that checks the request byte for byte and answers `code`. */
  async function daemon(code: number): Promise<{ path: string; got: () => Buffer }> {
    dir = mkdtempSync(join(tmpdir(), 'kr-'))
    const path = join(dir, 'control')
    let got = Buffer.alloc(0)
    server = createServer((s) => {
      s.on('data', (d: Buffer) => {
        got = Buffer.concat([got, d])
        // In two pieces: a stream may split anywhere.
        s.write(Buffer.from([0, 0, 0, 8, 0]))
        s.write(Buffer.from([0, 0, code]))
      })
    })
    await new Promise<void>((resolve) => server?.listen(path, resolve))
    return { path, got: () => got }
  }

  it('sends the credentials byte, the length, the operation and the password', async () => {
    const d = await daemon(0)
    expect(await unlockKeyring(d.path, 'pä55')).toBe('unlocked')
    expect(d.got().toString('hex')).toBe(`00${'00000011'}${'00000001'}${'00000005'}${Buffer.from('pä55').toString('hex')}`)
  })

  it('tells a wrong password from a keyring it cannot use', async () => {
    expect(await unlockKeyring((await daemon(1)).path, 'x')).toBe('denied')
    server?.close()
    expect(await unlockKeyring((await daemon(2)).path, 'x')).toBe('unreachable')
    expect(await unlockKeyring('/nonexistent/control', 'x')).toBe('unreachable')
  })
})

describe('asking in the terminal', () => {
  function ask(answers: (string | null)[], results: UnlockResult[], over: { interactive?: boolean; locked?: boolean } = {}) {
    const said: string[] = []
    const tried: string[] = []
    const done = askToUnlock({
      interactive: over.interactive ?? true,
      isLocked: async () => over.locked ?? true,
      readSecret: async (prompt) => { said.push(prompt); return answers.shift() ?? null },
      unlock: async (password) => { tried.push(password); return results.shift() ?? 'denied' },
      out: (text) => { said.push(text) },
    })
    return done.then(() => ({ said: said.join(''), tried }))
  }

  it('asks again after a wrong password and says when it is unlocked', async () => {
    const r = await ask(['wrong', 'right'], ['denied', 'unlocked'])
    expect(r.tried).toEqual(['wrong', 'right'])
    expect(r.said).toContain('That password did not unlock it.')
    expect(r.said).toMatch(/Keyring unlocked\.\n$/)
    expect(r.said).not.toContain('right')
  })

  it('carries on when skipped, after three wrong ones, or with no keyring to reach, saying how to unlock it later', async () => {
    for (const r of [await ask([''], []), await ask([null], []), await ask(['a', 'b', 'c', 'd'], []), await ask(['a'], ['unreachable'])]) {
      expect(r.tried.length).toBeLessThanOrEqual(3)
      expect(r.said).toContain('apiary --background')
    }
  })

  it('asks nothing when the keyring is open or nobody is at a terminal', async () => {
    expect((await ask(['a'], [], { locked: false })).said).toBe('')
    expect((await ask(['a'], [], { interactive: false })).said).toBe('')
  })
})

describe('reading a password', () => {
  function terminal() {
    const raw: boolean[] = []
    const input = Object.assign(new PassThrough(), { setRawMode: (on: boolean) => { raw.push(on) } })
    const shown: string[] = []
    return { input, raw, shown, answer: readSecret('Password: ', input as unknown as ReadStream, (t) => { shown.push(t) }) }
  }

  it('shows none of it, takes erasing into account and puts the terminal back', async () => {
    const t = terminal()
    t.input.write('secres\u007f')
    t.input.write('t\r')
    expect(await t.answer).toBe('secret')
    expect(t.shown.join('')).toBe('Password: \n')
    expect(t.raw).toEqual([true, false])
  })

  it('gives up on Ctrl+C and when the terminal goes away', async () => {
    const t = terminal()
    t.input.write('abc\u0003')
    expect(await t.answer).toBeNull()
    const gone = terminal()
    gone.input.end()
    expect(await gone.answer).toBeNull()
    expect(gone.raw).toEqual([true, false])
  })
})
