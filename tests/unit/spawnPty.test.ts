import { closeSync, mkdtempSync, openSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import { finished } from 'node:stream/promises'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { readToTheEnd } from '../../src/main/pty/spawnPty'

let dir = ''
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'apiary-last-words-')) })
afterEach(() => { rmSync(dir, { recursive: true, force: true }) })

/** A terminal whose stream gives `read` and then ends, while its descriptor still holds `left`. */
async function heard(read: string, left: string): Promise<string> {
  const file = join(dir, 'terminal')
  writeFileSync(file, left)
  const fd = openSync(file, 'r')
  const socket = Readable.from([read])
  let seen = ''
  socket.on('data', (d: string) => { seen += d })
  readToTheEnd({ _socket: socket, fd })
  await finished(socket)
  closeSync(fd)
  return seen
}

describe('the last words of a terminal', () => {
  it('are handed on when its stream ends before they were read', async () => {
    expect(await heard('Code: x\r\n', 'the code does not match ✗\r\n')).toBe('Code: x\r\nthe code does not match ✗\r\n')
  })

  it('are whole however long they are', async () => {
    const long = '✗ line\r\n'.repeat(40_000)
    expect(await heard('', long)).toBe(long)
  })

  it('add nothing when all of it was read', async () => {
    expect(await heard('done\r\n', '')).toBe('done\r\n')
  })

  it('are left alone for a terminal without a stream of its own', () => {
    expect(() => { readToTheEnd({}) }).not.toThrow()
  })
})
