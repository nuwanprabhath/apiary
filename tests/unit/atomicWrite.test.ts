import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import type * as Fs from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

/** The most bytes one `writeSync` takes, as a nearly full disk or a network folder does; null for all of them. */
const disk = vi.hoisted(() => ({ takes: null as number | null }))
vi.mock('node:fs', async (importOriginal) => {
  const actual = await importOriginal<typeof Fs>()
  const writeSync = (fd: number, data: string | Uint8Array, offset?: number, length?: number): number => {
    const bytes = typeof data === 'string' ? Buffer.from(data) : data
    const from = offset ?? 0
    const asked = length ?? bytes.length - from
    return actual.writeSync(fd, bytes, from, disk.takes === null ? asked : Math.min(asked, disk.takes))
  }
  return { ...actual, writeSync }
})

import { writeJsonAtomic, writePrivateBytes } from '../../src/main/fs/atomicWrite'

let dir: string
const file = () => join(dir, 'state.json')
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'apiary-atomic-'))
  disk.takes = null
})
afterEach(() => { rmSync(dir, { recursive: true, force: true }) })

describe('an atomic write', () => {
  it('writes every byte when the disk takes a few at a time', () => {
    const data = { name: 'naïve café ✓', list: [1, 2, 3] }
    disk.takes = 3
    writeJsonAtomic(file(), data)
    expect(JSON.parse(readFileSync(file(), 'utf8'))).toEqual(data)
  })

  it('writes every byte of a file of bytes', () => {
    const bytes = Uint8Array.from({ length: 100 }, (_, i) => i)
    disk.takes = 7
    writePrivateBytes(file(), bytes)
    expect([...readFileSync(file())]).toEqual([...bytes])
  })

  it('fails and keeps the old file when the disk takes nothing', () => {
    writeFileSync(file(), '{"kept":true}')
    disk.takes = 0
    expect(() => { writeJsonAtomic(file(), { kept: false }) }).toThrow(/whole file/)
    expect(readFileSync(file(), 'utf8')).toBe('{"kept":true}')
    expect(readdirSync(dir)).toEqual(['state.json'])
  })
})
