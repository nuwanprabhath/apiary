/** The world a case runs in leaves nothing on the disk, however the case ends. */
import { mkdirSync, mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { echoKit } from '../providers/echo/kit'
import { inWorld } from './world'

let own: string

beforeEach(() => {
  own = join(mkdtempSync(join(tmpdir(), 'apiary-world-')), 'tmp')
  mkdirSync(own)
  // Other files make worlds at the same time: only this one's may be counted.
  vi.stubEnv('TMPDIR', own)
})
afterEach(() => { vi.unstubAllEnvs(); rmSync(join(own, '..'), { recursive: true, force: true }) })

describe('the world of a case', () => {
  it('removes its folder when the case fails, and then the quit too', async () => {
    await expect(inWorld([echoKit], ({ c }) => {
      expect(readdirSync(own)).toHaveLength(1)
      c.chat.stopAll = () => Promise.reject(new Error('cannot stop'))
      return Promise.reject(new Error('the case failed'))
    })).rejects.toThrow('the case failed')
    expect(readdirSync(own)).toEqual([])
  })

  it('is over only once a look for a program is, which could still write into the folder', async () => {
    let looked = false
    await inWorld([echoKit], ({ c }) => {
      void c.service.providers.probe(echoKit.id).then(() => { looked = true })
      return Promise.resolve()
    })
    expect(looked).toBe(true)
    expect(readdirSync(own)).toEqual([])
  })

  it('removes its folder when it cannot start', async () => {
    const broken = { id: 'broken', install: () => { throw new Error('cannot start') } }
    await expect(inWorld([broken as never], () => Promise.resolve())).rejects.toThrow('cannot start')
    expect(readdirSync(own)).toEqual([])
  })
})
