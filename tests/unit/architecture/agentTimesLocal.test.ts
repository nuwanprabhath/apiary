import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const ROOT = resolve(__dirname, '../../..')
const SINGLE = ['src/main/proactive/snapshot.ts', 'src/main/desk/deskControls.ts', 'src/main/residents/residentLaunch.ts']

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name)
    return statSync(path).isDirectory() ? files(path) : path.endsWith('.ts') ? [path] : []
  })
}

describe('text an agent reads carries local times', () => {
  it('has no toISOString in the modules that write agent text', () => {
    const found = [...files(join(ROOT, 'src/main/residents')), ...SINGLE.map((f) => join(ROOT, f))]
      .filter((f) => /toISOString\(/.test(readFileSync(f, 'utf8')))
      .map((f) => f.slice(ROOT.length + 1))
    // Use agentTime from @shared/time: an ISO (UTC) time makes an agent misjudge the day.
    expect(found).toEqual([])
  })
})
