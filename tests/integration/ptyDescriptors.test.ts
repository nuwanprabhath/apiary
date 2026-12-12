import { describe, it, expect, afterAll, beforeAll, vi } from 'vitest'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readdirSync, readlinkSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PtyManager } from '../../src/main/pty/ptyManager'

// macOS allows `kern.tty.ptmx_max` (511) ptys for the whole machine, so a master Apiary keeps after
// its child exits is a terminal no app can open until Apiary quits. node-pty 1.1.0 kept three
// descriptors per pty (master, revoked slave, kqueue) on macOS; Linux never leaked.
function ptmxDescriptors(): number | null {
  if (process.platform === 'darwin') {
    const out = execFileSync('lsof', ['-p', String(process.pid)], { encoding: 'utf8' })
    return out.split('\n').filter((line) => line.includes('/dev/ptmx')).length
  }
  if (process.platform === 'linux') {
    return readdirSync('/proc/self/fd').filter((fd) => {
      try { return readlinkSync(`/proc/self/fd/${fd}`) === '/dev/ptmx' } catch { return false }
    }).length
  }
  return null
}

let realShell: string | undefined
beforeAll(() => { realShell = process.env.SHELL; process.env.SHELL = '/bin/sh' })
afterAll(() => { if (realShell === undefined) delete process.env.SHELL; else process.env.SHELL = realShell })

describe.skipIf(ptmxDescriptors() === null)('pty descriptors', () => {
  it('releases every pty master once its program has exited', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'apiary-ptyfd-'))
    const manager = new PtyManager()
    try {
      const before = ptmxDescriptors()
      const exited = new Set<string>()
      manager.onExit((id) => { exited.add(id) })
      for (let i = 0; i < 20; i++) manager.spawn({ id: `fd-${i}`, cwd: dir, command: 'exit 0' })
      await vi.waitFor(() => { expect(exited.size).toBe(20) }, { timeout: 15000 })
      await vi.waitFor(() => { expect(ptmxDescriptors()).toBe(before) }, { timeout: 5000 })
    } finally {
      await manager.killAll()
      rmSync(dir, { recursive: true, force: true })
    }
  }, 30000)
})
